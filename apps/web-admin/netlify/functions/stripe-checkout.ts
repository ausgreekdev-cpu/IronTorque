import {
  createStripeClient,
  getSubscription,
  json,
  siteUrl,
  upsertSubscription,
  verifyAccessToken,
  type NetlifyEvent,
  type NetlifyResponse,
} from "./_billing-shared.js";

/**
 * POST /.netlify/functions/stripe-checkout   (Authorization: Bearer <jwt>)
 * Creates (or reuses) the org's Stripe customer and a subscription
 * Checkout Session. The org is taken from the verified JWT app_metadata,
 * never from the request body. Returns { url } for redirect.
 */
export async function handler(
  event: NetlifyEvent,
): Promise<NetlifyResponse> {
  if (event.httpMethod !== "POST") return json(405, { error: "method_not_allowed" });
  const priceId = process.env.STRIPE_PRICE_ID;
  if (!priceId) return json(503, { error: "billing_not_configured" });

  const user = await verifyAccessToken(event);
  const orgId = user?.app_metadata.active_org_id;
  if (!user || !orgId) return json(401, { error: "unauthorized" });

  try {
    const stripe = await createStripeClient();
    const existing = await getSubscription(orgId).catch(() => null);
    let customerId = existing?.external_customer_id ?? null;
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: user.email,
        metadata: { org_id: orgId },
      });
      customerId = customer.id;
      await upsertSubscription({
        org_id: orgId,
        provider: "stripe",
        status: existing?.status ?? "inactive",
        plan_tier: existing?.plan_tier ?? null,
        seat_limit: existing?.seat_limit ?? null,
        current_period_end: existing?.current_period_end ?? null,
        external_customer_id: customerId,
        external_sub_id: existing?.external_sub_id ?? null,
        updated_at: new Date().toISOString(),
      });
    }

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer: customerId,
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${siteUrl()}/?billing=success`,
      cancel_url: `${siteUrl()}/?billing=cancelled`,
      client_reference_id: orgId,
      metadata: { org_id: orgId },
      subscription_data: { metadata: { org_id: orgId } },
    });
    return json(200, { url: session.url });
  } catch (err) {
    console.error("stripe-checkout failed", err);
    return json(500, { error: "checkout_failed" });
  }
}
