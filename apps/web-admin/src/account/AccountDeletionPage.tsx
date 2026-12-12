/**
 * Public, unauthenticated account-deletion page.
 * Required for Google Play Console data-deletion compliance:
 * reachable at /account-deletion with no login.
 */
export function AccountDeletionPage() {
  return (
    <main className="shell">
      <h1>Delete your IronTorque account</h1>
      <p>
        You can delete your IronTorque Ops account and leave your
        organisation at any time:
      </p>
      <ol>
        <li>
          In the field app or web console, sign in and open{" "}
          <strong>Account settings</strong>.
        </li>
        <li>
          Choose <strong>Leave organisation</strong> to remove only your
          membership in the current organisation, or{" "}
          <strong>Delete my account</strong> (type DELETE to confirm) to
          permanently delete your login across all organisations.
        </li>
        <li>
          If you cannot sign in, contact the support address in your
          organisation&apos;s service agreement from your account email
          address and request account deletion. We verify identity before
          proceeding.
        </li>
      </ol>
      <h2>What is deleted</h2>
      <ul>
        <li>Your login credentials and organisation memberships.</li>
        <li>Offline data on the device is purged when you leave/delete.</li>
      </ul>
      <h2>What is retained</h2>
      <ul>
        <li>
          Tax invoices, payment records and audit logs are retained for the
          period required by Australian law (generally 5 years for tax
          records) and then deleted. Operational records shared with your
          organisation (jobs, inspections, timesheets) remain visible to
          the organisation with your personal attribution removed where
          deletion is requested.
        </li>
        <li>Backups containing your data are purged within 90 days.</li>
      </ul>
      <p>
        Requests are completed within 30 days. This page applies to both the
        IronTorque Ops web console and the IronTorque Field Ops Android app.
      </p>
    </main>
  );
}
