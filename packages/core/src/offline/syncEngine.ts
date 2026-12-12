import type { Uuid } from "../domain.js";
import { assertNoInlineBinary } from "./media.js";
import {
  assertValidOrgId,
  opsTable,
  trackSyncController,
  type IronTorqueDB,
  type SyncOp,
  type SyncQueueRow,
  type SyncTableName,
} from "./tenantDb.js";

/**
 * Idempotent offline sync engine.
 *
 * Writes: every local mutation is stamped with `org_id`, `device_id`, and a
 * UUID `client_mutation_id`, then queued. Push sends batches to the
 * server-side `apply_offline_mutations` RPC, which deduplicates on
 * (org_id, client_mutation_id) — so retries after a lost response are safe.
 *
 * Pull: per-table cursor `since = last_server_updated_at`, stored in
 * `sync_state`; rows with `deleted_at != null` are applied as tombstones.
 */

export const SYNC_TABLES: SyncTableName[] = [
  "jobs",
  "assets",
  "inspections",
  "parts",
  "timesheets",
  "sync_logs",
  "quotes",
  "invoices",
];

const EPOCH = "1970-01-01T00:00:00.000Z";
const DEVICE_ID_KEY = "irontorque_device_id";

export function createClientMutationId(): Uuid {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === "function") {
    return c.randomUUID();
  }
  // RFC 4122 v4 fallback for very old WebViews.
  const bytes = new Uint8Array(16);
  (globalThis.crypto as Crypto).getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as Uuid;
}

export function getDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const created = createClientMutationId();
    localStorage.setItem(DEVICE_ID_KEY, created);
    return created;
  } catch {
    // Private mode / non-browser env: stable-for-session id only.
    return "ephemeral-device";
  }
}

export interface MutationInput {
  org_id: Uuid;
  table: SyncTableName;
  op?: SyncOp;
  record_id: Uuid;
  /** Full record being written (typed domain objects accepted). */
  record: object;
  client_mutation_id?: Uuid;
  device_id?: string;
}

/**
 * Queue a mutation. Idempotent locally: re-enqueueing an existing
 * client_mutation_id returns the original row instead of duplicating it.
 */
export async function enqueueMutation(
  db: IronTorqueDB,
  input: MutationInput,
): Promise<SyncQueueRow> {
  assertValidOrgId(input.org_id);
  assertNoInlineBinary(input.record);
  const recordFields = input.record as Record<string, unknown>;
  const recordOrg = recordFields.org_id;
  if (recordOrg !== undefined && recordOrg !== input.org_id) {
    throw new Error(
      `record.org_id (${String(recordOrg)}) does not match queue org_id (${input.org_id})`,
    );
  }
  const clientMutationId = input.client_mutation_id ?? createClientMutationId();
  const existing = await db.sync_queue
    .where("client_mutation_id")
    .equals(clientMutationId)
    .filter((row) => row.org_id === input.org_id)
    .first();
  if (existing) return existing;

  const row: SyncQueueRow = {
    org_id: input.org_id,
    table: input.table,
    op: input.op ?? "upsert",
    record_id: input.record_id,
    client_mutation_id: clientMutationId,
    device_id: input.device_id ?? getDeviceId(),
    status: "pending",
    retry_count: 0,
    next_retry_at: null,
    last_error: null,
    created_at: new Date().toISOString(),
    payload: { ...recordFields, org_id: input.org_id, id: input.record_id },
  };
  const id = await db.sync_queue.add(row);
  return { ...row, id };
}

export interface PushMutation {
  client_mutation_id: Uuid;
  table: SyncTableName;
  op: SyncOp;
  record: Record<string, unknown>;
}

export interface PushTransport {
  push(orgId: Uuid, mutations: PushMutation[]): Promise<{
    applied: number;
    duplicates: number;
  }>;
}

/** Supabase transport: delegates dedupe + tenancy checks to the RPC. */
export function createSupabasePushTransport(client: {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: unknown }>;
}): PushTransport {
  return {
    async push(orgId, mutations) {
      const { data, error } = await client.rpc("apply_offline_mutations", {
        payload: { org_id: orgId, mutations },
      });
      if (error) {
        throw new Error(
          `apply_offline_mutations failed: ${
            typeof error === "object" && error !== null && "message" in error
              ? String((error as { message: unknown }).message)
              : String(error)
          }`,
        );
      }
      const result = (data ?? { applied: 0, duplicates: 0 }) as {
        applied: number;
        duplicates: number;
      };
      return result;
    },
  };
}

export interface PushOptions {
  now?: Date;
  batchSize?: number;
  maxRetries?: number;
}

export interface PushResult {
  sent: number;
  applied: number;
  duplicates: number;
  failed: number;
  deadLettered: number;
}

function backoffIso(now: Date, retryCount: number): string {
  // 30s, 60s, 120s … capped at 15 minutes.
  const seconds = Math.min(30 * 2 ** retryCount, 900);
  return new Date(now.getTime() + seconds * 1000).toISOString();
}

export async function pushPendingMutations(
  db: IronTorqueDB,
  orgId: Uuid,
  transport: PushTransport,
  options: PushOptions = {},
): Promise<PushResult> {
  assertValidOrgId(orgId);
  const now = options.now ?? new Date();
  const batchSize = options.batchSize ?? 50;
  const maxRetries = options.maxRetries ?? 5;

  const candidates = (
    await db.sync_queue
      .where("org_id")
      .equals(orgId)
      .filter(
        (row) =>
          (row.status === "pending" || row.status === "failed") &&
          (row.next_retry_at === null || row.next_retry_at <= now.toISOString()),
      )
      .toArray()
  )
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .slice(0, batchSize);

  if (candidates.length === 0) {
    return { sent: 0, applied: 0, duplicates: 0, failed: 0, deadLettered: 0 };
  }

  await db.sync_queue
    .where("org_id")
    .equals(orgId)
    .modify((row) => {
      if (
        candidates.some(
          (c) => c.client_mutation_id === row.client_mutation_id,
        )
      ) {
        row.status = "syncing";
      }
    });

  const mutations: PushMutation[] = candidates.map((row) => ({
    client_mutation_id: row.client_mutation_id,
    table: row.table,
    op: row.op,
    record: row.payload,
  }));

  try {
    const { applied, duplicates } = await transport.push(orgId, mutations);
    // Applied AND server-duplicates are both terminal successes locally:
    // the server ledger holds the dedupe record either way.
    await db.sync_queue.bulkDelete(
      candidates.map((c) => c.id!).filter((id) => id !== undefined),
    );
    return {
      sent: candidates.length,
      applied,
      duplicates,
      failed: 0,
      deadLettered: 0,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    let deadLettered = 0;
    await db.transaction("rw", db.sync_queue, async () => {
      for (const row of candidates) {
        const retryCount = row.retry_count + 1;
        const dead = retryCount >= maxRetries;
        if (dead) deadLettered += 1;
        await db.sync_queue.update(row.id!, {
          status: dead ? "dead" : "failed",
          retry_count: retryCount,
          next_retry_at: dead ? null : backoffIso(now, retryCount),
          last_error: message,
        });
      }
    });
    return {
      sent: candidates.length,
      applied: 0,
      duplicates: 0,
      failed: candidates.length - deadLettered,
      deadLettered,
    };
  }
}

export type PullFetcher = (
  table: SyncTableName,
  sinceIso: string,
) => Promise<Array<Record<string, unknown>>>;

export async function getSyncCursor(
  db: IronTorqueDB,
  table: SyncTableName,
): Promise<string> {
  const row = await db.sync_state.get(table);
  return row?.last_server_updated_at ?? EPOCH;
}

/** Pull one table since its cursor; soft-deletes land as tombstone rows. */
export async function pullTable(
  db: IronTorqueDB,
  table: SyncTableName,
  fetcher: PullFetcher,
): Promise<number> {
  const since = await getSyncCursor(db, table);
  const records = await fetcher(table, since);
  if (records.length === 0) return 0;

  let maxCursor = since;
  const tableRef = opsTable(db, table);
  await db.transaction("rw", tableRef, db.sync_state, async () => {
    for (const record of records) {
      await tableRef.put(record as never);
      const serverUpdatedAt = record.server_updated_at;
      if (
        typeof serverUpdatedAt === "string" &&
        serverUpdatedAt > maxCursor
      ) {
        maxCursor = serverUpdatedAt;
      }
    }
    await db.sync_state.put({
      table_name: table,
      last_server_updated_at: maxCursor,
    });
  });
  return records.length;
}

export interface SyncLoopDeps {
  transport: PushTransport;
  fetcher?: PullFetcher;
  intervalMs?: number;
}

export interface SyncLoopHandle {
  stop: () => void;
  runOnce: () => Promise<void>;
}

/**
 * Background loop: pull every table, then push the queue. Registered with
 * the tenant registry so `teardownTenantDB` (sign-out/org switch) halts it.
 */
export function startSyncLoop(
  db: IronTorqueDB,
  orgId: Uuid,
  deps: SyncLoopDeps,
): SyncLoopHandle {
  assertValidOrgId(orgId);
  const controller = new AbortController();
  const untrack = trackSyncController(orgId, controller);
  let running = false;

  const runOnce = async (): Promise<void> => {
    if (running || controller.signal.aborted) return;
    running = true;
    try {
      if (deps.fetcher) {
        for (const table of SYNC_TABLES) {
          if (controller.signal.aborted) return;
          await pullTable(db, table, deps.fetcher);
        }
      }
      if (!controller.signal.aborted) {
        await pushPendingMutations(db, orgId, deps.transport);
      }
    } finally {
      running = false;
    }
  };

  const interval = setInterval(() => {
    void runOnce();
  }, deps.intervalMs ?? 30_000);
  controller.signal.addEventListener("abort", () => clearInterval(interval));

  return {
    stop: () => {
      controller.abort();
      untrack();
    },
    runOnce,
  };
}
