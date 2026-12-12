import { useState } from "react";
import { teardownTenantDB, type Uuid } from "@irontorque/core";
import { supabase } from "./supabase.js";

/**
 * In-app Leave Organisation / Delete Account (Google Play requirement).
 *
 * Leave: removes the caller's own membership row (RLS: self-delete) and
 * purges the tenant's on-device database.
 * Delete account: posts to the configured account-deletion endpoint
 * (web-admin `delete-account` function) when VITE_DELETE_ACCOUNT_URL is
 * set; otherwise shows the public deletion instructions so the path is
 * always discoverable in-app.
 */
export function AccountActions({
  orgId,
  onSignedOut,
}: {
  orgId: Uuid;
  onSignedOut: () => void;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [showDeleteInfo, setShowDeleteInfo] = useState(false);
  const [busy, setBusy] = useState(false);

  async function leaveOrganisation() {
    if (!supabase) return;
    setBusy(true);
    try {
      const { data } = await supabase.auth.getUser();
      const userId = data.user?.id;
      if (userId) {
        await supabase
          .from("org_members")
          .delete()
          .eq("user_id", userId)
          .eq("org_id", orgId);
      }
      await teardownTenantDB(orgId, true);
      await supabase.auth.signOut();
      onSignedOut();
    } finally {
      setBusy(false);
    }
  }

  async function deleteAccount() {
    const endpoint = import.meta.env.VITE_DELETE_ACCOUNT_URL;
    if (!supabase) return;
    if (!endpoint) {
      setShowDeleteInfo(true);
      return;
    }
    setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          "content-type": "application/json",
        },
        body: JSON.stringify({ scope: "delete_account", confirm: true }),
      });
      if (!res.ok) throw new Error("delete failed");
      await teardownTenantDB(orgId, true);
      await supabase.auth.signOut();
      onSignedOut();
    } catch {
      setMessage(
        "Account deletion could not be completed in-app. See the deletion instructions below or contact your fleet administrator.",
      );
      setShowDeleteInfo(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Account">
      <h2>Account</h2>
      <p>
        <button type="button" disabled={busy} onClick={() => void leaveOrganisation()}>
          Leave organisation
        </button>{" "}
        <button type="button" disabled={busy} onClick={() => void deleteAccount()}>
          Delete my account
        </button>
      </p>
      {showDeleteInfo && (
        <p>
          To delete your account: sign in to the IronTorque web console,
          open Account settings and choose “Delete my account”, or visit
          the public account-deletion page linked in the Play listing and
          follow the steps there. Deletion completes within 30 days; tax
          records are retained as required by law.
        </p>
      )}
      {message && <p role="alert">{message}</p>}
    </section>
  );
}
