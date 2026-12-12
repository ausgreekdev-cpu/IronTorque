/**
 * Public privacy policy page (referenced by the Android build via
 * VITE_PRIVACY_POLICY_URL and required by Google Play).
 */
export function PrivacyPolicyPage() {
  return (
    <main className="shell">
      <h1>Privacy Policy — IronTorque Ops</h1>
      <p>Effective 13 December 2026.</p>

      <h2>What we collect</h2>
      <ul>
        <li>
          Account data: your name, email address, organisation membership
          and role.
        </li>
        <li>
          Operational data you create in the service: jobs, assets,
          inspections and their photos, parts, timesheets, quotes and
          invoices.
        </li>
        <li>
          Device data on the field app: a random device identifier used to
          make offline synchronisation safe, kept on your device.
        </li>
      </ul>

      <h2>How it is used</h2>
      <ul>
        <li>To provide dispatch, field operations and client job-status services to your organisation.</li>
        <li>To sync your offline work securely when connectivity returns.</li>
        <li>To operate billing and integrations your organisation administrator enables (for example payments and accounting/ELD providers).</li>
      </ul>

      <h2>Sharing</h2>
      <p>
        Operational data is visible to members of your organisation according
        to their role. Client-portal links show only the single job, quote
        and invoice they reference. We use cloud hosting and service
        providers to operate IronTorque; we do not sell personal information.
      </p>

      <h2>Retention and deletion</h2>
      <p>
        You can delete your account in the app or web console under Account
        settings, or follow the public{" "}
        <a href="/account-deletion">account deletion instructions</a>.
        Tax invoices and transaction records are retained as required by
        Australian law; backups are purged within 90 days of deletion.
      </p>

      <h2>Contact</h2>
      <p>
        For privacy requests, contact the support address in your
        organisation&apos;s service agreement from your account email
        address.
      </p>
    </main>
  );
}
