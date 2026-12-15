import { createHash, timingSafeEqual } from "node:crypto";

/**
 * ELD webhook receiver.
 *
 * Route (see netlify.toml redirect):
 *   POST /api/webhooks/eld/:orgId/:secretToken
 *
 * The raw secret token in the URL is never stored. Its sha256 hex digest is
 * compared in constant time against `org_integrations.webhook_secret_hash`
 * for the target org's enabled ELD integrations (teltonika / samsara).
 * Accepted payloads are logged to `sync_logs` via the service role so the
 * dispatch board can surface device events; a failed insert returns 500 so
 * the sender retries (at-least-once delivery).
 */

interface NetlifyEvent {
  httpMethod: string;
  path: string;
  body: string | null;
  isBase64Encoded?: boolean;
  queryStringParameters?: Record<string, string | null> | null;
}

interface NetlifyResponse {
  statusCode: number;
  headers?: Record<string, string>;
  body: string;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(statusCode: number, body: unknown): NetlifyResponse {
  return {
    statusCode,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Constant-time comparison of two hex digests (length-safe). */
function hashesEqual(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, "utf8");
  const b = Buffer.from(bHex, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function parseRoute(event: NetlifyEvent): { orgId: string; secretToken: string } | null {
  // Primary: .../api/webhooks/eld/<orgId>/<secretToken> in the request path.
  const parts = event.path.split("/").filter(Boolean);
  const idx = parts.indexOf("eld");
  if (idx !== -1 && parts[idx + 1] && parts[idx + 2]) {
    return { orgId: parts[idx + 1], secretToken: parts[idx + 2] };
  }
  // Fallback for Netlify rewrites: ?rest=<orgId>/<secretToken> (see netlify.toml).
  const rest = event.queryStringParameters?.rest;
  if (rest) {
    const [orgId, secretToken] = rest.split("/").filter(Boolean);
    if (orgId && secretToken) return { orgId, secretToken };
  }
  const orgId = event.queryStringParameters?.orgId;
  const secretToken = event.queryStringParameters?.secretToken;
  if (orgId && secretToken) return { orgId, secretToken };
  return null;
}

async function supabaseRest(
  path: string,
  init: RequestInit,
): Promise<{ status: number; data: unknown }> {
  const url = process.env.SUPABASE_URL;
  const serviceKey =
    process.env.SUPABASE_SECRET_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error("SUPABASE_URL / SUPABASE_SECRET_KEY not configured");
  }
  const res = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

export async function handler(event: NetlifyEvent): Promise<NetlifyResponse> {
  if (event.httpMethod !== "POST") return json(405, { error: "method_not_allowed" });

  const route = parseRoute(event);
  if (!route || !UUID_RE.test(route.orgId)) {
    return json(404, { error: "not_found" });
  }

  if (
    !process.env.SUPABASE_URL ||
    !(process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY)
  ) {
    return json(503, { error: "not_configured" });
  }

  let payload: Record<string, unknown> = {};
  try {
    const raw = event.isBase64Encoded && event.body
      ? Buffer.from(event.body, "base64").toString("utf8")
      : event.body ?? "";
    payload = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    return json(400, { error: "invalid_json" });
  }

  // Fetch the org's ELD integrations; compare digests in constant time.
  const integrations = await supabaseRest(
    `org_integrations?org_id=eq.${route.orgId}&provider=in.(teltonika,samsara)&enabled=eq.true&select=provider,webhook_secret_hash`,
    { method: "GET" },
  ).catch(() => null);
  if (!integrations || integrations.status !== 200) {
    return json(500, { error: "lookup_failed" });
  }

  const presentedHash = sha256Hex(route.secretToken);
  const rows = integrations.data as Array<{
    provider: string;
    webhook_secret_hash: string | null;
  }>;
  const match = rows.find(
    (r) => r.webhook_secret_hash && hashesEqual(presentedHash, r.webhook_secret_hash),
  );
  if (!match) return json(401, { error: "invalid_secret" });

  const eventId = crypto.randomUUID();
  const summary = JSON.stringify(payload).slice(0, 500);
  const inserted = await supabaseRest("sync_logs", {
    method: "POST",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({
      id: eventId,
      org_id: route.orgId,
      table_name: "eld_webhook_events",
      record_id: eventId,
      client_mutation_id: crypto.randomUUID(),
      message: `[${match.provider}] ${summary}`,
    }),
  }).catch(() => null);

  if (!inserted || inserted.status >= 300) {
    return json(500, { error: "persist_failed" });
  }
  return json(202, { accepted: true, event_id: eventId });
}
