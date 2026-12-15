/**
 * Shared helpers for web-admin Netlify functions (server-side only).
 * Imported by the Stripe + account functions; the `_` prefix keeps Netlify
 * from deploying this file as its own endpoint.
 */

export interface NetlifyEvent {
  httpMethod: string;
  headers: Record<string, string | undefined>;
  queryStringParameters?: Record<string, string | null> | null;
  body: string | null;
  isBase64Encoded?: boolean;
}

export interface NetlifyResponse {
  statusCode: number;
  headers?: Record<string, string>;
  body: string;
}

export function json(statusCode: number, body: unknown): NetlifyResponse {
  return {
    statusCode,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

export function siteUrl(): string {
  return (
    process.env.SITE_URL ??
    process.env.URL ??
    "http://localhost:5173"
  ).replace(/\/$/, "");
}

export function supabaseUrl(): string | null {
  return process.env.SUPABASE_URL ?? null;
}

export function serviceKey(): string | null {
  // New sb_secret_ keys preferred; legacy service_role JWT accepted as fallback.
  return (
    process.env.SUPABASE_SECRET_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY ??
    null
  );
}

export interface VerifiedUser {
  id: string;
  email?: string;
  app_metadata: {
    active_org_id?: string;
    org_role?: string;
    [key: string]: unknown;
  };
}

/**
 * Verify the caller's Supabase access token against Auth and return the
 * user (including server-set app_metadata claims). This is the ONLY way
 * billing functions learn the caller's organisation — never trust an
 * org_id sent in the request body.
 */
export async function verifyAccessToken(
  event: NetlifyEvent,
): Promise<VerifiedUser | null> {
  const header = event.headers.authorization ?? event.headers.Authorization;
  const token = header?.toLowerCase().startsWith("bearer ")
    ? header.slice(7).trim()
    : null;
  const url = supabaseUrl();
  const apiKey =
    process.env.SUPABASE_PUBLISHABLE_KEY ?? serviceKey();
  if (!token || !url || !apiKey) return null;
  const res = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: apiKey, authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const user = (await res.json()) as VerifiedUser;
  return user?.id ? user : null;
}

export async function supabaseRest(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; data: unknown }> {
  const url = supabaseUrl();
  const key = serviceKey();
  if (!url || !key) throw new Error("Supabase server env not configured");
  const res = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: key,
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      prefer: "return=minimal,resolution=merge-duplicates",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

export interface SubscriptionRow {
  org_id: string;
  provider: string;
  status: string;
  plan_tier: string | null;
  seat_limit: number | null;
  current_period_end: string | null;
  external_customer_id: string | null;
  external_sub_id: string | null;
  updated_at: string;
}

export async function getSubscription(
  orgId: string,
): Promise<SubscriptionRow | null> {
  const { status, data } = await supabaseRest(
    "GET",
    `org_subscriptions?org_id=eq.${orgId}&select=*&limit=1`,
  );
  if (status !== 200) throw new Error("subscription lookup failed");
  const rows = data as SubscriptionRow[];
  return rows[0] ?? null;
}

export async function upsertSubscription(row: SubscriptionRow): Promise<void> {
  const { status } = await supabaseRest("POST", "org_subscriptions", row);
  if (status >= 300) throw new Error("subscription upsert failed");
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function createStripeClient(): Promise<any> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY not configured");
  const Stripe = (await import("stripe")).default;
  return new Stripe(key);
}
/* eslint-enable @typescript-eslint/no-explicit-any */
