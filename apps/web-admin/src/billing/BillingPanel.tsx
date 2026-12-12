import { useEffect, useMemo, useState } from "react";
import {
  getTenantDB,
  SupabaseEntitlementProvider,
  EntitlementService,
  useEntitlements,
  type Uuid,
} from "@irontorque/core";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "../supabase.js";

async function billingRedirect(
  session: Session,
  fn: "stripe-checkout" | "stripe-portal",
  setError: (msg: string) => void,
): Promise<void> {
  try {
    const res = await fetch(`/.netlify/functions/${fn}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${session.access_token}`,
        "content-type": "application/json",
      },
      body: "{}",
    });
    const data = (await res.json().catch(() => ({}))) as {
      url?: string;
      error?: string;
    };
    if (!res.ok || !data.url) {
      setError(
        data.error === "billing_not_configured"
          ? "Billing is not configured for this environment yet."
          : "Could not start billing. Please try again or contact support.",
      );
      return;
    }
    window.location.assign(data.url);
  } catch {
    setError("Network error contacting billing. Please try again.");
  }
}

export function BillingPanel() {
  const [session, setSession] = useState<Session | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const orgId = (session?.user.app_metadata.active_org_id as Uuid | undefined) ?? null;
  const service = useMemo(() => {
    if (!supabase || !orgId) return null;
    return new EntitlementService(
      getTenantDB(orgId),
      new SupabaseEntitlementProvider(supabase),
    );
  }, [orgId]);
  const { state, snapshot } = useEntitlements(service, orgId);

  if (!supabase) {
    return (
      <section aria-label="Billing">
        <h2>Billing</h2>
        <p>
          Supabase is not configured in this build (VITE_SUPABASE_URL /
          VITE_SUPABASE_PUBLISHABLE_KEY). Billing appears here once configured.
        </p>
      </section>
    );
  }

  if (!session) {
    return (
      <section aria-label="Billing sign in">
        <h2>Billing</h2>
        <p>Sign in with your organisation account to manage subscription billing.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            void supabase!.auth
              .signInWithPassword({ email, password })
              .then(({ error: authError }) => {
                if (authError) setError(authError.message);
              })
              .finally(() => setBusy(false));
          }}
        >
          <label>
            Email{" "}
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>{" "}
          <label>
            Password{" "}
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>{" "}
          <button type="submit" disabled={busy}>
            Sign in
          </button>
        </form>
        {error && <p role="alert">{error}</p>}
      </section>
    );
  }

  return (
    <section aria-label="Billing">
      <h2>Billing</h2>
      {!orgId ? (
        <p>Your account has no active organisation yet. Create or join one to enable billing.</p>
      ) : (
        <>
          <p>
            Status: <strong>{state}</strong>
            {snapshot?.plan_tier ? <> · Plan: {snapshot.plan_tier}</> : null}
            {snapshot?.current_period_end ? (
              <> · Current period ends {new Date(snapshot.current_period_end).toLocaleDateString("en-AU")}</>
            ) : null}
          </p>
          <p>
            <button
              type="button"
              onClick={() => void billingRedirect(session, "stripe-checkout", setError)}
            >
              Subscribe / Upgrade
            </button>{" "}
            <button
              type="button"
              onClick={() => void billingRedirect(session, "stripe-portal", setError)}
            >
              Manage billing
            </button>
          </p>
          {error && <p role="alert">{error}</p>}
          <p className="muted">
            Field technicians never see payment screens — the mobile app is
            login-only and defers to this web console.
          </p>
        </>
      )}
    </section>
  );
}
