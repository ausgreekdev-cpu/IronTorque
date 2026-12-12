import { useEffect, useState } from "react";
import { teardownTenantDB, type Uuid } from "@irontorque/core";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "../supabase.js";

/**
 * Account settings: leave organisation + delete account.
 * Full account deletion goes through the server-side delete-account
 * function (admin API); leaving an org removes only the caller's
 * membership row and purges the tenant's on-device database.
 */
export function AccountSettings() {
  const [session, setSession] = useState<Session | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, next) =>
      setSession(next),
    );
    return () => sub.subscription.unsubscribe();
  }, []);

  if (!supabase) return null;
  if (!session) {
    return (
      <section aria-label="Account">
        <h2>Account</h2>
        <p>
          Sign in via the Billing panel above to manage your organisation
          membership or delete your account.
        </p>
      </section>
    );
  }

  const orgId = session.user.app_metadata.active_org_id as Uuid | undefined;

  async function callDeleteAccount(scope: "leave_org" | "delete_account") {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/.netlify/functions/delete-account", {
        method: "POST",
        headers: {
          authorization: `Bearer ${session!.access_token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          scope,
          org_id: orgId,
          confirm: confirmText === "DELETE",
        }),
      });
      if (!res.ok) {
        setMessage("That request could not be completed. Please try again or contact support.");
        return;
      }
      if (orgId) await teardownTenantDB(orgId, true);
      await supabase!.auth.signOut();
      setMessage(
        scope === "leave_org"
          ? "You have left this organisation on this device."
          : "Your account has been deleted.",
      );
    } catch {
      setMessage("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Account settings">
      <h2>Account</h2>
      <p>Signed in as {session.user.email}</p>
      <p>
        <button
          type="button"
          disabled={busy || !orgId}
          onClick={() => void callDeleteAccount("leave_org")}
        >
          Leave organisation
        </button>
      </p>
      <div>
        <label>
          Type DELETE to confirm account deletion{" "}
          <input
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            aria-label="Type DELETE to confirm"
          />
        </label>{" "}
        <button
          type="button"
          disabled={busy || confirmText !== "DELETE"}
          onClick={() => void callDeleteAccount("delete_account")}
        >
          Delete my account
        </button>
      </div>
      {message && <p role="status">{message}</p>}
      <p className="muted">
        Deleting your account removes your login and organisation memberships.
        Tax invoices and transaction records are retained as required by law.
        See the public <a href="/account-deletion">account deletion page</a> for details.
      </p>
    </section>
  );
}
