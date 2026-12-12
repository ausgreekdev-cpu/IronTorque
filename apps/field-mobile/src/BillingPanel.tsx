/**
 * Web-only billing information panel.
 *
 * This module is loaded exclusively through a build-time-guarded dynamic
 * import (see App.tsx / billingGuard.ts): in Android builds
 * `VITE_IS_NATIVE_ANDROID=true` folds the guard to a literal `false` and
 * this code is eliminated entirely — no billing UI, links, or SDKs ship
 * in the Play bundle. Subscription changes happen in the web console.
 */
export function BillingPanel() {
  return (
    <section aria-label="Subscription">
      <h2>Subscription</h2>
      <p>
        Your organisation&apos;s subscription is managed by your fleet
        administrator in the IronTorque web console. Nothing needs to be
        purchased in this app.
      </p>
    </section>
  );
}
