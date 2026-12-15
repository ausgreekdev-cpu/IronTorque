import { createHash } from "node:crypto";

/**
 * Client-portal token validation endpoint.
 *
 *   GET /.netlify/functions/portal-job?token=<raw-token>
 *
 * Raw tokens are never stored: the sha256 of the presented token is looked
 * up in `client_portal_tokens` (service role), expiry/revocation checked,
 * and ONLY the scoped DTO for that one job (job + quotes + invoices) is
 * returned. All failures collapse to the same 401 so the endpoint does not
 * leak whether a token exists.
 */

interface NetlifyEvent {
  httpMethod: string;
  queryStringParameters: Record<string, string | null> | null;
}

interface NetlifyResponse {
  statusCode: number;
  headers?: Record<string, string>;
  body: string;
}

function json(statusCode: number, body: unknown): NetlifyResponse {
  return {
    statusCode,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
    body: JSON.stringify(body),
  };
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

async function supabaseGet(path: string): Promise<{ status: number; data: unknown }> {
  const url = process.env.SUPABASE_URL;
  const serviceKey =
    process.env.SUPABASE_SECRET_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("SUPABASE_URL / SUPABASE_SECRET_KEY not configured");
  const res = await fetch(`${url}/rest/v1/${path}`, {
    headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` },
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

const UNAUTHORIZED = () => json(401, { error: "invalid_or_expired_token" });

export async function handler(event: NetlifyEvent): Promise<NetlifyResponse> {
  if (event.httpMethod !== "GET") return json(405, { error: "method_not_allowed" });
  const token = event.queryStringParameters?.token;
  if (!token) return UNAUTHORIZED();
  if (
    !process.env.SUPABASE_URL ||
    !(process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY)
  ) {
    return json(503, { error: "not_configured" });
  }

  const tokenHash = sha256Hex(token);
  const tokenLookup = await supabaseGet(
    `client_portal_tokens?token_hash=eq.${tokenHash}&select=org_id,job_id,expires_at,revoked_at&limit=1`,
  ).catch(() => null);
  if (!tokenLookup || tokenLookup.status !== 200) return json(500, { error: "lookup_failed" });

  const rows = tokenLookup.data as Array<{
    org_id: string;
    job_id: string;
    expires_at: string;
    revoked_at: string | null;
  }>;
  const grant = rows[0];
  if (!grant || grant.revoked_at || new Date(grant.expires_at) <= new Date()) {
    return UNAUTHORIZED();
  }

  const [jobRes, quoteRes, invoiceRes] = await Promise.all([
    supabaseGet(
      `jobs?id=eq.${grant.job_id}&org_id=eq.${grant.org_id}&select=id,title,status,scheduled_at,updated_at&limit=1`,
    ),
    supabaseGet(
      `quotes?job_id=eq.${grant.job_id}&org_id=eq.${grant.org_id}&select=id,status,total_cents`,
    ),
    supabaseGet(
      `invoices?job_id=eq.${grant.job_id}&org_id=eq.${grant.org_id}&select=id,status,total_cents`,
    ),
  ]);
  if (jobRes.status !== 200 || quoteRes.status !== 200 || invoiceRes.status !== 200) {
    return json(500, { error: "lookup_failed" });
  }

  const jobs = jobRes.data as Array<Record<string, unknown>>;
  const job = jobs[0];
  if (!job) return UNAUTHORIZED();

  return json(200, {
    job,
    quotes: quoteRes.data,
    invoices: invoiceRes.data,
  });
}
