import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import type { JobRecord, Uuid } from "../src/domain.js";
import { registerLocalMedia, buildStoragePath } from "../src/offline/media.js";
import {
  enqueueMutation,
  pullTable,
  pushPendingMutations,
  type PushTransport,
} from "../src/offline/syncEngine.js";
import { getTenantDB } from "../src/offline/tenantDb.js";

function jobRecord(orgId: Uuid): JobRecord {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID() as Uuid,
    org_id: orgId,
    created_at: now,
    updated_at: now,
    server_updated_at: now,
    deleted_at: null,
    title: "Diesel service",
    status: "scheduled",
    asset_id: null,
    customer_name: "Acme Haulage",
    description: null,
    scheduled_at: null,
  };
}

const okTransport = (applied: number, duplicates = 0): PushTransport => ({
  async push() {
    return { applied, duplicates };
  },
});

describe("enqueueMutation", () => {
  it("stamps org_id, device_id and a client_mutation_id", async () => {
    const orgId = crypto.randomUUID() as Uuid;
    const db = getTenantDB(orgId);
    const record = jobRecord(orgId);
    const row = await enqueueMutation(db, {
      org_id: orgId,
      table: "jobs",
      record_id: record.id,
      record: { ...record },
      device_id: "device-test-1",
    });
    expect(row.org_id).toBe(orgId);
    expect(row.device_id).toBe("device-test-1");
    expect(row.client_mutation_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(row.status).toBe("pending");
  });

  it("deduplicates on client_mutation_id (same row returned, no duplicate)", async () => {
    const orgId = crypto.randomUUID() as Uuid;
    const db = getTenantDB(orgId);
    const record = jobRecord(orgId);
    const cmid = crypto.randomUUID() as Uuid;
    const first = await enqueueMutation(db, {
      org_id: orgId,
      table: "jobs",
      record_id: record.id,
      record: { ...record },
      client_mutation_id: cmid,
    });
    const second = await enqueueMutation(db, {
      org_id: orgId,
      table: "jobs",
      record_id: record.id,
      record: { ...record },
      client_mutation_id: cmid,
    });
    expect(second.id).toBe(first.id);
    expect(await db.sync_queue.count()).toBe(1);
  });

  it("rejects records with inline base64 media", async () => {
    const orgId = crypto.randomUUID() as Uuid;
    const db = getTenantDB(orgId);
    const record = jobRecord(orgId);
    await expect(
      enqueueMutation(db, {
        org_id: orgId,
        table: "inspections",
        record_id: record.id,
        record: { ...record, photo_base64: "data:image/jpeg;base64,AAAA" },
      }),
    ).rejects.toThrow(/base64|Inline binary/);
  });
});

describe("pushPendingMutations", () => {
  it("clears the queue on applied success", async () => {
    const orgId = crypto.randomUUID() as Uuid;
    const db = getTenantDB(orgId);
    const record = jobRecord(orgId);
    await enqueueMutation(db, {
      org_id: orgId,
      table: "jobs",
      record_id: record.id,
      record: { ...record },
    });
    const result = await pushPendingMutations(db, orgId, okTransport(1));
    expect(result).toMatchObject({ sent: 1, applied: 1, failed: 0 });
    expect(await db.sync_queue.count()).toBe(0);
  });

  it("treats server-side duplicates as success (idempotent retry)", async () => {
    const orgId = crypto.randomUUID() as Uuid;
    const db = getTenantDB(orgId);
    const record = jobRecord(orgId);
    await enqueueMutation(db, {
      org_id: orgId,
      table: "jobs",
      record_id: record.id,
      record: { ...record },
    });
    const result = await pushPendingMutations(db, orgId, okTransport(0, 1));
    expect(result).toMatchObject({ sent: 1, applied: 0, duplicates: 1 });
    expect(await db.sync_queue.count()).toBe(0);
  });

  it("backs off on failure and dead-letters after maxRetries", async () => {
    const orgId = crypto.randomUUID() as Uuid;
    const db = getTenantDB(orgId);
    const record = jobRecord(orgId);
    const queued = await enqueueMutation(db, {
      org_id: orgId,
      table: "jobs",
      record_id: record.id,
      record: { ...record },
    });
    const failing: PushTransport = {
      async push() {
        throw new Error("network down");
      },
    };
    const t0 = new Date();
    const first = await pushPendingMutations(db, orgId, failing, {
      now: t0,
      maxRetries: 2,
    });
    expect(first).toMatchObject({ sent: 1, failed: 1, deadLettered: 0 });
    const afterFirst = await db.sync_queue.get(queued.id!);
    expect(afterFirst?.status).toBe("failed");
    expect(afterFirst?.retry_count).toBe(1);
    expect(afterFirst?.next_retry_at).toBeTruthy();

    const later = new Date(t0.getTime() + 10 * 60_000);
    const second = await pushPendingMutations(db, orgId, failing, {
      now: later,
      maxRetries: 2,
    });
    expect(second).toMatchObject({ sent: 1, failed: 0, deadLettered: 1 });
    const afterSecond = await db.sync_queue.get(queued.id!);
    expect(afterSecond?.status).toBe("dead");
    expect(afterSecond?.last_error).toContain("network down");
  });
});

describe("pullTable", () => {
  it("applies soft-delete tombstones and advances the cursor", async () => {
    const orgId = crypto.randomUUID() as Uuid;
    const db = getTenantDB(orgId);
    const live = jobRecord(orgId);
    const tombstone = {
      ...jobRecord(orgId),
      server_updated_at: "2026-12-13T01:00:00.000Z",
    };
    live.server_updated_at = "2026-12-13T02:00:00.000Z";
    tombstone.deleted_at = "2026-12-13T01:00:00.000Z";

    const seenSince: string[] = [];
    const count = await pullTable(db, "jobs", async (_table, since) => {
      seenSince.push(since);
      return [tombstone, live] as unknown as Array<Record<string, unknown>>;
    });
    expect(count).toBe(2);
    expect(seenSince[0]).toBe("1970-01-01T00:00:00.000Z");
    expect((await db.jobs.get(tombstone.id))?.deleted_at).toBeTruthy();

    await pullTable(db, "jobs", async (_table, since) => {
      seenSince.push(since);
      return [];
    });
    expect(seenSince[1]).toBe("2026-12-13T02:00:00.000Z");
  });
});

describe("media offload", () => {
  it("registers metadata + file URI only, with tenant storage path", async () => {
    const orgId = crypto.randomUUID() as Uuid;
    const db = getTenantDB(orgId);
    const job = jobRecord(orgId);
    const row = await registerLocalMedia(db, {
      org_id: orgId,
      job_id: job.id,
      kind: "photo",
      local_uri: "file:///data/user/0/com.irontorque.ops/files/photo.jpg",
    });
    expect(row.status).toBe("local");
    expect(row.local_uri.startsWith("data:")).toBe(false);
    expect(buildStoragePath(orgId, job.id, `${row.id}.jpg`)).toBe(
      `${orgId}/${job.id}/${row.id}.jpg`,
    );
    await expect(
      registerLocalMedia(db, {
        org_id: orgId,
        job_id: job.id,
        kind: "photo",
        local_uri: "data:image/jpeg;base64,AAAA",
      }),
    ).rejects.toThrow(/data URI/);
  });
});
