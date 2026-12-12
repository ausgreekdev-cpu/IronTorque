import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import type { JobRecord, Uuid } from "../src/domain.js";
import {
  getTenantDB,
  teardownTenantDB,
  tenantDbName,
} from "../src/offline/tenantDb.js";

function job(orgId: Uuid, id: string, title: string): JobRecord {
  const now = new Date().toISOString();
  return {
    id: id as Uuid,
    org_id: orgId,
    created_at: now,
    updated_at: now,
    server_updated_at: now,
    deleted_at: null,
    title,
    status: "draft",
    asset_id: null,
    customer_name: null,
    description: null,
    scheduled_at: null,
  };
}

describe("getTenantDB isolation", () => {
  it("namespaces the IndexedDB per organisation", () => {
    const orgId = crypto.randomUUID() as Uuid;
    expect(tenantDbName(orgId)).toBe(`irontorque_v5_${orgId}`);
    expect(getTenantDB(orgId).name).toBe(`irontorque_v5_${orgId}`);
  });

  it("Org A cannot read Org B's store", async () => {
    const orgA = crypto.randomUUID() as Uuid;
    const orgB = crypto.randomUUID() as Uuid;
    const jobId = crypto.randomUUID() as Uuid;

    const dbA = getTenantDB(orgA);
    await dbA.jobs.put(job(orgA, jobId, "Org A job"));

    const dbB = getTenantDB(orgB);
    expect(await dbB.jobs.count()).toBe(0);
    expect(await dbB.jobs.get(jobId)).toBeUndefined();
    expect((await dbA.jobs.get(jobId))?.title).toBe("Org A job");
  });

  it("rejects non-UUID org ids (no unscoped/global DB names)", () => {
    expect(() => getTenantDB("global")).toThrow(/Invalid org_id/);
    expect(() => tenantDbName("")).toThrow(/Invalid org_id/);
  });

  it("teardown with purge deletes only that tenant's database", async () => {
    const orgPurge = crypto.randomUUID() as Uuid;
    const orgKeep = crypto.randomUUID() as Uuid;
    const jobId = crypto.randomUUID() as Uuid;

    await getTenantDB(orgPurge).jobs.put(job(orgPurge, jobId, "purge me"));
    await getTenantDB(orgKeep).jobs.put(job(orgKeep, jobId, "keep me"));

    await teardownTenantDB(orgPurge, true);

    expect(await getTenantDB(orgPurge).jobs.count()).toBe(0);
    expect(await getTenantDB(orgKeep).jobs.count()).toBe(1);
  });
});
