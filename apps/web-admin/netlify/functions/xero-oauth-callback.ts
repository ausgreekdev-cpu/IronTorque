import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Xero OAuth2 callback.
 *
 * Route (see netlify.toml redirect):
 *   GET /api/integrations/xero/callback?code=...&state=...
 *
 * `state` is an HMAC-signed, org-bound token minted by the Integrations
 * settings screen: base64url(JSON{org_id,nonce,exp}) + "." + hexHmac.
 * After verifying the signature + expiry, the auth code is exchanged at
 * Xero's token endpoint and ONLY the refresh token is persisted — into
 * Supabase Vault via the `store_integration_secret` RPC (service_role).
 * Plaintext Xero tokens never touch application tables or logs.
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
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function redirect(location: string): NetlifyResponse {
  return { statusCode: 302, headers: { location }, body: "" };
}

function stateSecret(): string | null {
  return (
    process.env.XERO_STATE_SECRET ??
    process.env.SUPABASE_SECRET_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY ??
    null
  );
}

/** Verify `base64url(payload).hexHmacSha256(payload)` signed state. */
export function verifySignedState(
  state: string,
  secret: string,
): { org_id: string; nonce: string; exp: number } | null {
  const [encoded, signature] = state.split(".");
  if (!encoded || !signature) return null;
  const expected = createHmac("sha256", secret).update(encoded).digest("hex");
  const presented = Buffer.from(signature, "utf8");
  const wanted = Buffer.from(expected, "utf8");
  if (presented.length !== wanted.length || !timingSafeEqual(presented, wanted)) {
    return null;
  }
  try {
    const payload = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as { org_id: string; nonce: string; exp: number };
    if (!payload.org_id || !payload.nonce || typeof payload.exp !== "number") return null;
    if (payload.exp * 1000 < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

async function exchangeCodeForTokens(code: string): Promise<{
  access_token: string;
  refresh_token: string;
  expires_in: number;
} | null> {
  const clientId = process.env.XERO_CLIENT_ID;
  const clientSecret = process.env.XERO_CLIENT_SECRET;
  const redirectUri = process.env.XERO_REDIRECT_URI;
  if (!clientId || !clientSecret || !redirectUri) return null;

  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const res = await fetch("https://identity.xero.com/connect/token", {
    method: "POST",
    headers: {
      authorization: `Basic ${basic}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
    }).toString(),
  });
  if (!res.ok) return null;
  return (await res.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  };
}

async function storeRefreshTokenInVault(
  orgId: string,
  refreshToken: string,
): Promise<boolean> {
  const url = process.env.SUPABASE_URL;
  const serviceKey =
    process.env.SUPABASE_SECRET_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return false;
  const res = await fetch(`${url}/rest/v1/rpc/store_integration_secret`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      p_org_id: orgId,
      p_provider: "xero",
      p_secret_name: `xero-refresh-${orgId}`,
      p_secret: refreshToken,
    }),
  });
  return res.ok;
}

export async function handler(event: NetlifyEvent): Promise<NetlifyResponse> {
  if (event.httpMethod !== "GET") return json(405, { error: "method_not_allowed" });
  const code = event.queryStringParameters?.code;
  const state = event.queryStringParameters?.state;
  const secret = stateSecret();
  if (!code || !state || !secret) return json(400, { error: "missing_params" });

  const signed = verifySignedState(state, secret);
  if (!signed) return json(401, { error: "invalid_state" });

  const tokens = await exchangeCodeForTokens(code);
  if (!tokens?.refresh_token) return json(502, { error: "token_exchange_failed" });

  const stored = await storeRefreshTokenInVault(signed.org_id, tokens.refresh_token);
  if (!stored) return json(500, { error: "vault_store_failed" });

  return redirect(
    `/integrations?xero=connected&org=${encodeURIComponent(signed.org_id)}`,
  );
}
