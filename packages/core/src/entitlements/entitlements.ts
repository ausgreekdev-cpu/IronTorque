import type { SupabaseClient } from "@supabase/supabase-js";
import type { OrgSubscription, Uuid } from "../domain.js";
import type {
  EntitlementCacheRow,
  IronTorqueDB,
} from "../offline/tenantDb.js";
import { assertValidOrgId } from "../offline/tenantDb.js";

/**
 * Shared subscription entitlements (billing model: B2B_COMPANION).
 *
 * `web-admin` owns billing (Stripe). `field-mobile` is login-only and never
 * sells anything. Both read entitlements through this one interface, cached
 * in the tenant Dexie DB with a 7-day offline grace window so mechanics in
 * dead zones are not locked out by a lapsed refresh.
 *
 * A Play Billing v8 / RevenueCat provider can be dropped in later by
 * implementing `EntitlementProvider` — no call-site changes required.
 */

export const BILLING_MODEL = "B2B_COMPANION" as const;
export type BillingModel = typeof BILLING_MODEL;

/** How long a cached snapshot stays trustworthy while offline. */
export const OFFLINE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

export interface EntitlementProvider {
  readonly providerName: string;
  getSubscription(orgId: Uuid): Promise<OrgSubscription | null>;
}

/** Reads `org_subscriptions` through RLS (active-org members may SELECT). */
export class SupabaseEntitlementProvider implements EntitlementProvider {
  readonly providerName = BILLING_MODEL;

  constructor(private readonly client: SupabaseClient) {}

  async getSubscription(orgId: Uuid): Promise<OrgSubscription | null> {
    const { data, error } = await this.client
      .from("org_subscriptions")
      .select(
        "org_id,provider,status,plan_tier,seat_limit,current_period_end,external_customer_id,external_sub_id,updated_at",
      )
      .eq("org_id", orgId)
      .maybeSingle();
    if (error) throw new Error("Failed to load subscription");
    return (data as OrgSubscription | null) ?? null;
  }
}

/**
 * Grace rule: a snapshot is valid while it was fetched within the last
 * 7 days AND (for active/trialing/past_due) the paid period ended at most
 * 7 days ago. Canceled/inactive subscriptions are never valid.
 */
export function isEntitlementValid(
  snapshot: EntitlementCacheRow | null,
  now: Date = new Date(),
): boolean {
  if (!snapshot) return false;
  const nowMs = now.getTime();
  const fetchedMs = Date.parse(snapshot.fetched_at);
  if (Number.isNaN(fetchedMs) || nowMs - fetchedMs > OFFLINE_GRACE_MS) {
    return false;
  }
  if (snapshot.status === "canceled" || snapshot.status === "inactive") {
    return false;
  }
  if (!snapshot.current_period_end) return true;
  const periodEndMs = Date.parse(snapshot.current_period_end);
  if (Number.isNaN(periodEndMs)) return false;
  return nowMs - periodEndMs <= OFFLINE_GRACE_MS;
}

export class EntitlementService {
  constructor(
    private readonly db: IronTorqueDB,
    private readonly provider: EntitlementProvider,
  ) {}

  async refresh(orgId: Uuid): Promise<EntitlementCacheRow | null> {
    assertValidOrgId(orgId);
    const subscription = await this.provider.getSubscription(orgId);
    if (!subscription) return null;
    const row: EntitlementCacheRow = {
      ...subscription,
      fetched_at: new Date().toISOString(),
    };
    await this.db.entitlements.put(row);
    return row;
  }

  async getCached(orgId: Uuid): Promise<EntitlementCacheRow | null> {
    return (await this.db.entitlements.get(orgId)) ?? null;
  }

  /**
   * Access check that survives dead zones: try a live refresh; on failure
   * (offline) fall back to the cached snapshot + grace rule. With no cache
   * and no network the answer is false.
   */
  async checkAccess(orgId: Uuid, now: Date = new Date()): Promise<boolean> {
    assertValidOrgId(orgId);
    let snapshot: EntitlementCacheRow | null = null;
    try {
      snapshot = await this.refresh(orgId);
    } catch {
      snapshot = await this.getCached(orgId);
    }
    snapshot ??= await this.getCached(orgId);
    return isEntitlementValid(snapshot, now);
  }
}
