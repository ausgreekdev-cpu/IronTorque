import {
  createStripeClient,
  getSubscription,
  json,
  siteUrl,
  verifyAccessToken,
  type NetlifyEvent,
  type NetlifyResponse,
} from "./_billing-shared.js";

/**
 * POST /.netlify/functions/stripe-portal   (Authorization: Bearer <jwt>)
 * Creates a Stripe Customer Portal session for the caller's organisation.
 * Returns { url } for redirect.
 */
export async function handler(
  event: NetlifyEvent,
): Promise<NetlifyResponse> {
  if (event.httpMethod !== "POST") return json(405, { error: "method_not_allowed" });

  const user = await verifyAccessToken(event);
  const orgId = user?.app_metadata.active_org_id;
  if (!user || !orgId) return json(401, { error: "unauthorized" });

  try {
    const subscription = await getSubscription(orgId);
    const customerId = subscription?.external_customer_id;
    if (!customerId) return json(409, { error: "no_billing_customer" });

    const stripe = await createStripeClient();
    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: `${siteUrl()}/?billing=portal`,
    });
    return json(200, { url: session.url });
  } catch (err) {
    console.error("stripe-portal failed", err);
    return json(500, { error: "portal_failed" });
  }
}
