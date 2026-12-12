import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import type { OrgSubscription, Uuid } from "../src/domain.js";
import {
  EntitlementService,
  isEntitlementValid,
  type EntitlementProvider,
} from "../src/entitlements/entitlements.js";
import type { EntitlementCacheRow } from "../src/offline/tenantDb.js";
import { getTenantDB } from "../src/offline/tenantDb.js";

const NOW = new Date("2026-12-13T12:00:00.000Z");

function row(overrides: Partial<EntitlementCacheRow>): EntitlementCacheRow {
  return {
    org_id: crypto.randomUUID() as Uuid,
    provider: "stripe",
    status: "active",
    plan_tier: "pro",
    seat_limit: 10,
    current_period_end: "2027-01-13T12:00:00.000Z",
    external_customer_id: "cus_test",
    external_sub_id: "sub_test",
    updated_at: "2026-12-13T12:00:00.000Z",
    fetched_at: "2026-12-13T11:00:00.000Z",
    ...overrides,
  };
}

describe("isEntitlementValid (7-day offline grace)", () => {
  it("accepts a fresh active snapshot", () => {
    expect(isEntitlementValid(row({}), NOW)).toBe(true);
  });

  it("rejects a snapshot fetched more than 7 days ago", () => {
    expect(
      isEntitlementValid(row({ fetched_at: "2026-12-05T12:00:00.000Z" }), NOW),
    ).toBe(false);
  });

  it("honours grace when the period ended 3 days ago but data is fresh", () => {
    expect(
      isEntitlementValid(
        row({
          current_period_end: "2026-12-10T12:00:00.000Z",
          fetched_at: "2026-12-13T11:00:00.000Z",
        }),
        NOW,
      ),
    ).toBe(true);
  });

  it("rejects when the period ended more than 7 days ago", () => {
    expect(
      isEntitlementValid(
        row({ current_period_end: "2026-12-05T12:00:00.000Z" }),
        NOW,
      ),
    ).toBe(false);
  });

  it("rejects canceled/inactive regardless of freshness", () => {
    expect(isEntitlementValid(row({ status: "canceled" }), NOW)).toBe(false);
    expect(isEntitlementValid(row({ status: "inactive" }), NOW)).toBe(false);
    expect(isEntitlementValid(null, NOW)).toBe(false);
  });
});

describe("EntitlementService", () => {
  function subscription(orgId: Uuid): OrgSubscription {
    return {
      org_id: orgId,
      provider: "manual",
      status: "active",
      plan_tier: "fleet",
      seat_limit: 25,
      current_period_end: "2027-01-13T12:00:00.000Z",
      external_customer_id: null,
      external_sub_id: null,
      updated_at: NOW.toISOString(),
    };
  }

  it("caches the refreshed snapshot in the tenant DB", async () => {
    const orgId = crypto.randomUUID() as Uuid;
    const provider: EntitlementProvider = {
      providerName: "test",
      async getSubscription() {
        return subscription(orgId);
      },
    };
    const service = new EntitlementService(getTenantDB(orgId), provider);
    const refreshed = await service.refresh(orgId);
    expect(refreshed?.org_id).toBe(orgId);
    expect(await service.getCached(orgId)).toMatchObject({
      status: "active",
      plan_tier: "fleet",
    });
  });

  it("falls back to the cache within grace when the network fails", async () => {
    const orgId = crypto.randomUUID() as Uuid;
    const ok: EntitlementProvider = {
      providerName: "test",
      async getSubscription() {
        return subscription(orgId);
      },
    };
    const service = new EntitlementService(getTenantDB(orgId), ok);
    await service.refresh(orgId);

    const offline = new EntitlementService(getTenantDB(orgId), {
      providerName: "test",
      async getSubscription() {
        throw new Error("offline");
      },
    });
    expect(await offline.checkAccess(orgId, new Date())).toBe(true);
  });
});
