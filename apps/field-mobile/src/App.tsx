import { useEffect, useState, type ComponentType } from "react";
import {
  EntitlementService,
  getTenantDB,
  SupabaseEntitlementProvider,
  type Uuid,
} from "@irontorque/core";
import type { Session } from "@supabase/supabase-js";
import { AccountActions } from "./AccountActions.js";
import { HardwarePanel } from "./HardwarePanel.js";
import { supabase } from "./supabase.js";

type GateState = "loading" | "active" | "inactive";

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [gate, setGate] = useState<GateState>("loading");
  const [BillingPanel, setBillingPanel] =
    useState<ComponentType | null>(null);

  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, next) => {
      setSession(next);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // Billing UI is web-only. On native Android builds the env flag is folded
  // to a literal at build time (vite.config.ts), this branch disappears,
  // and the BillingPanel chunk is never emitted into the APK/AAB.
  useEffect(() => {
    if (!import.meta.env.VITE_IS_NATIVE_ANDROID) {
      void import("./BillingPanel.js").then((mod) =>
        setBillingPanel(() => mod.BillingPanel),
      );
    }
  }, []);

  const orgId = (session?.user.app_metadata.active_org_id as Uuid | undefined) ?? null;

  useEffect(() => {
    if (!supabase || !orgId) return;
    let cancelled = false;
    setGate("loading");
    const service = new EntitlementService(
      getTenantDB(orgId),
      new SupabaseEntitlementProvider(supabase),
    );
    void service
      .checkAccess(orgId)
      .then((active) => {
        if (!cancelled) setGate(active ? "active" : "inactive");
      })
      .catch(() => {
        if (!cancelled) setGate("inactive");
      });
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  if (!supabase) {
    return (
      <main className="shell">
        <h1>IronTorque Field Ops</h1>
        <p>
          This build is not configured (missing VITE_SUPABASE_URL /
          VITE_SUPABASE_PUBLISHABLE_KEY). Set them and rebuild.
        </p>
      </main>
    );
  }

  if (!session) {
    return (
      <main className="shell">
        <h1>IronTorque Field Ops</h1>
        <p>Sign in with your organisation account to access your jobs.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setLoginError(null);
            void supabase!.auth
              .signInWithPassword({ email, password })
              .then(({ error }) => {
                if (error) setLoginError(error.message);
              });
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
          </label>
          <label>
            Password{" "}
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <button type="submit">Sign in</button>
        </form>
        {loginError && <p role="alert">{loginError}</p>}
      </main>
    );
  }

  if (!orgId) {
    return (
      <main className="shell">
        <h1>IronTorque Field Ops</h1>
        <p>
          Your account is not attached to an active organisation yet. Contact
          your fleet administrator to be added.
        </p>
      </main>
    );
  }

  if (gate === "inactive") {
    return (
      <main className="shell">
        <h1>IronTorque Field Ops</h1>
        <p>
          Your organization&apos;s account is currently inactive. Contact your
          fleet administrator to restore access.
        </p>
        <AccountActions orgId={orgId} onSignedOut={() => setSession(null)} />
      </main>
    );
  }

  return (
    <main className="shell">
      <h1>IronTorque Field Ops</h1>
      {gate === "loading" ? (
        <p>Checking your organisation&apos;s subscription…</p>
      ) : (
        <p>
          Signed in. Your offline job queue, inspections and timesheets sync
          automatically when coverage returns.
        </p>
      )}
      <HardwarePanel />
      {BillingPanel ? <BillingPanel /> : null}
      <AccountActions orgId={orgId} onSignedOut={() => setSession(null)} />
    </main>
  );
}
