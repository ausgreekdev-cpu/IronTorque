/**
 * Play Billing policy guard.
 *
 * On native Android (`VITE_IS_NATIVE_ANDROID=true`, folded to a literal at
 * build time) billing UI is dead-code eliminated and never shipped.
 */
export const billingEnabled: boolean =
  !import.meta.env.VITE_IS_NATIVE_ANDROID;
