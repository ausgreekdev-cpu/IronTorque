import { billingEnabled } from "./billingGuard.js";

export function App() {
  return (
    <main className="shell">
      <h1>IronTorque Field Ops</h1>
      <p>Offline-first job queue for field technicians. Login only — billing is managed by your fleet administrator in the web console.</p>
      {billingEnabled ? null : (
        <p className="muted">Native Android build: subscription billing is not available in this app.</p>
      )}
    </main>
  );
}
