import {
  json,
  serviceKey,
  supabaseRest,
  supabaseUrl,
  verifyAccessToken,
  type NetlifyEvent,
  type NetlifyResponse,
} from "./_billing-shared.js";

/**
 * POST /.netlify/functions/delete-account   (Authorization: Bearer <jwt>)
 * Body: { "scope": "leave_org" | "delete_account", "confirm": true }
 *
 * Identity comes from the verified token only — a user can leave/delete
 * ONLY their own memberships and account. `delete_account` requires an
 * explicit confirm flag (the UI collects a typed DELETE) and removes the
 * Auth user via the Supabase admin API (service key, server-side only).
 */
export async function handler(
  event: NetlifyEvent,
): Promise<NetlifyResponse> {
  if (event.httpMethod !== "POST") return json(405, { error: "method_not_allowed" });

  const user = await verifyAccessToken(event);
  if (!user) return json(401, { error: "unauthorized" });

  let body: { scope?: string; confirm?: boolean; org_id?: string } = {};
  try {
    body = event.body ? (JSON.parse(event.body) as typeof body) : {};
  } catch {
    return json(400, { error: "invalid_json" });
  }

  const url = supabaseUrl();
  const key = serviceKey();
  if (!url || !key) return json(503, { error: "not_configured" });

  try {
    if (body.scope === "leave_org") {
      const orgId = body.org_id ?? user.app_metadata.active_org_id;
      if (!orgId) return json(400, { error: "missing_org_id" });
      const { status } = await supabaseRest(
        "DELETE",
        `org_members?user_id=eq.${user.id}&org_id=eq.${orgId}`,
      );
      if (status >= 300) return json(500, { error: "leave_org_failed" });
      return json(200, { left_org: orgId });
    }

    if (body.scope === "delete_account") {
      if (body.confirm !== true) return json(400, { error: "confirmation_required" });
      const { status: membershipStatus } = await supabaseRest(
        "DELETE",
        `org_members?user_id=eq.${user.id}`,
      );
      if (membershipStatus >= 300) {
        return json(500, { error: "membership_cleanup_failed" });
      }
      const res = await fetch(`${url}/auth/v1/admin/users/${user.id}`, {
        method: "DELETE",
        headers: { apikey: key, authorization: `Bearer ${key}` },
      });
      if (!res.ok) return json(500, { error: "account_delete_failed" });
      return json(200, { deleted: true });
    }

    return json(400, { error: "invalid_scope" });
  } catch (err) {
    console.error("delete-account failed", err);
    return json(500, { error: "delete_account_failed" });
  }
}
