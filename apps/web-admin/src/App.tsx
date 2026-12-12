import { AccountDeletionPage } from "./account/AccountDeletionPage.js";
import { AccountSettings } from "./account/AccountSettings.js";
import { PrivacyPolicyPage } from "./account/PrivacyPolicyPage.js";
import { BillingPanel } from "./billing/BillingPanel.js";

export function App() {
  if (window.location.pathname === "/account-deletion") {
    return <AccountDeletionPage />;
  }
  if (window.location.pathname === "/privacy-policy") {
    return <PrivacyPolicyPage />;
  }
  return (
    <main className="shell">
      <h1>IronTorque Ops — Dispatch Admin</h1>
      <p>
        Multi-tenant dispatch board, fleet CRM, Xero/ELD configuration and
        subscription billing for your organisation.
      </p>
      <BillingPanel />
      <AccountSettings />
    </main>
  );
}
