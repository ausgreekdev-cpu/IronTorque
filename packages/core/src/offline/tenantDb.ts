import Dexie, { type Table } from "dexie";
import type {
  AssetRecord,
  InspectionRecord,
  InvoiceRecord,
  JobRecord,
  PartRecord,
  QuoteRecord,
  SubscriptionProvider,
  SubscriptionStatus,
  SyncLogRecord,
  TimesheetRecord,
  Uuid,
} from "../domain.js";

/**
 * Tenant-namespaced Dexie factory.
 *
 * There is deliberately NO singleton/global database: every organisation
 * gets its own IndexedDB database named `irontorque_v5_${orgId}` so one
 * tenant's offline store can never be read by another tenant on a shared
 * tablet. `teardownTenantDB` halts the sync loop, closes the handle, and
 * (for sign-out / Shared Tablet Mode) deletes the database entirely.
 */

export type SyncTableName =
  | "jobs"
  | "assets"
  | "inspections"
  | "parts"
  | "timesheets"
  | "sync_logs"
  | "quotes"
  | "invoices";

export type SyncOp = "upsert" | "delete";
export type SyncStatus = "pending" | "syncing" | "synced" | "failed" | "dead";

export interface SyncQueueRow {
  /** Auto-increment primary key (Dexie `++id` in the schema string). */
  id?: number;
  org_id: Uuid;
  table: SyncTableName;
  op: SyncOp;
  record_id: Uuid;
  /** Idempotency key minted at enqueue time; stable across every retry. */
  client_mutation_id: Uuid;
  device_id: string;
  status: SyncStatus;
  retry_count: number;
  next_retry_at: string | null;
  last_error: string | null;
  created_at: string;
  /** Full record payload. Media binaries are forbidden — see media.ts. */
  payload: Record<string, unknown>;
}

export type MediaKind = "photo" | "signature" | "document";
export type MediaStatus = "local" | "uploaded" | "failed";

export interface MediaRow {
  id: Uuid;
  org_id: Uuid;
  job_id: Uuid;
  inspection_id: Uuid | null;
  kind: MediaKind;
  /** `file://…` on Android (Capacitor Filesystem), `dexie://media/<id>` on web. Never a data URI. */
  local_uri: string;
  storage_bucket: string | null;
  storage_path: string | null;
  status: MediaStatus;
  created_at: string;
}

/** Web-only blob reference storage. Blobs only — base64 strings are rejected. */
export interface MediaBlobRow {
  id: Uuid;
  blob: Blob;
}

export interface SyncCursorRow {
  table_name: SyncTableName;
  last_server_updated_at: string;
}

/** Cached org_subscriptions snapshot for offline entitlement checks. */
export interface EntitlementCacheRow {
  org_id: Uuid;
  provider: SubscriptionProvider;
  status: SubscriptionStatus;
  plan_tier: string | null;
  seat_limit: number | null;
  current_period_end: string | null;
  external_customer_id: string | null;
  external_sub_id: string | null;
  updated_at: string;
  /** When this snapshot was fetched from the server (drives the 7-day grace). */
  fetched_at: string;
}

export class IronTorqueDB extends Dexie {
  jobs!: Table<JobRecord, string>;
  assets!: Table<AssetRecord, string>;
  inspections!: Table<InspectionRecord, string>;
  parts!: Table<PartRecord, string>;
  timesheets!: Table<TimesheetRecord, string>;
  sync_logs!: Table<SyncLogRecord, string>;
  quotes!: Table<QuoteRecord, string>;
  invoices!: Table<InvoiceRecord, string>;
  sync_queue!: Table<SyncQueueRow, number>;
  media!: Table<MediaRow, string>;
  media_blobs!: Table<MediaBlobRow, string>;
  sync_state!: Table<SyncCursorRow, string>;
  entitlements!: Table<EntitlementCacheRow, string>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      jobs: "id, org_id, server_updated_at, deleted_at",
      assets: "id, org_id, server_updated_at, deleted_at",
      inspections: "id, org_id, server_updated_at, deleted_at, job_id",
      parts: "id, org_id, server_updated_at, deleted_at, job_id",
      timesheets: "id, org_id, server_updated_at, deleted_at, job_id",
      sync_logs: "id, org_id, server_updated_at, deleted_at",
      quotes: "id, org_id, server_updated_at, deleted_at, job_id",
      invoices: "id, org_id, server_updated_at, deleted_at, job_id",
      sync_queue:
        "++id, org_id, table, client_mutation_id, [org_id+status], next_retry_at",
      media: "id, org_id, job_id, status",
      media_blobs: "id",
      sync_state: "table_name",
      entitlements: "org_id, fetched_at",
    });
  }
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function assertValidOrgId(orgId: string): asserts orgId is Uuid {
  if (!UUID_RE.test(orgId)) {
    throw new Error(`Invalid org_id (expected UUID): ${orgId}`);
  }
}

export function tenantDbName(orgId: string): string {
  assertValidOrgId(orgId);
  return `irontorque_v5_${orgId}`;
}

interface TenantEntry {
  db: IronTorqueDB;
  syncControllers: Set<AbortController>;
}

const registry = new Map<string, TenantEntry>();

export function getTenantDB(orgId: string): IronTorqueDB {
  assertValidOrgId(orgId);
  const existing = registry.get(orgId);
  if (existing) return existing.db;
  const db = new IronTorqueDB(tenantDbName(orgId));
  registry.set(orgId, { db, syncControllers: new Set() });
  return db;
}

/** Register a running sync loop so teardown can halt it. Returns unregister fn. */
export function trackSyncController(
  orgId: string,
  controller: AbortController,
): () => void {
  assertValidOrgId(orgId);
  getTenantDB(orgId);
  const entry = registry.get(orgId);
  if (!entry) throw new Error(`Tenant DB not registered: ${orgId}`);
  entry.syncControllers.add(controller);
  return () => {
    entry.syncControllers.delete(controller);
  };
}

/**
 * Sign-out / org-switch teardown: abort sync loops, close the handle, and
 * delete the on-device database when `purgeLocal` is set (Shared Tablet Mode
 * or explicit "forget this device" sign-out).
 */
export async function teardownTenantDB(
  orgId: string,
  purgeLocal: boolean,
): Promise<void> {
  assertValidOrgId(orgId);
  const entry = registry.get(orgId);
  if (!entry) {
    if (purgeLocal) {
      await new IronTorqueDB(tenantDbName(orgId)).delete().catch(() => undefined);
    }
    return;
  }
  for (const controller of entry.syncControllers) controller.abort();
  entry.syncControllers.clear();
  registry.delete(orgId);
  entry.db.close();
  if (purgeLocal) {
    await entry.db.delete().catch(() => undefined);
  }
}

/** Typed access to an operational table by sync name. */
export function opsTable<T = Record<string, unknown>>(
  db: IronTorqueDB,
  table: SyncTableName,
): Table<T, string> {
  return db.table(table) as Table<T, string>;
}
