import {
  createStripeClient,
  getSubscription,
  json,
  supabaseRest,
  upsertSubscription,
  type NetlifyEvent,
  type NetlifyResponse,
  type SubscriptionRow,
} from "./_billing-shared.js";

/**
 * POST /.netlify/functions/stripe-webhook
 * Verifies the Stripe signature, then mirrors subscription state into
 * `org_subscriptions` (the row every app's EntitlementProvider reads).
 * Register this endpoint URL + events in the Stripe Dashboard:
 *   customer.subscription.created / .updated / .deleted
 *   checkout.session.completed
 */

export function mapSubscriptionStatus(stripeStatus: string): string {
  switch (stripeStatus) {
    case "active":
    case "trialing":
    case "past_due":
    case "canceled":
      return stripeStatus;
    case "unpaid":
    case "paused":
      return "past_due";
    default:
      return "inactive";
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function periodEndIso(subscription: any): string | null {
  const unix =
    subscription.current_period_end ??
    subscription.items?.data?.[0]?.current_period_end;
  return typeof unix === "number" ? new Date(unix * 1000).toISOString() : null;
}

async function orgIdForSubscription(subscription: any): Promise<string | null> {
  const fromMetadata = subscription.metadata?.org_id;
  if (fromMetadata) return fromMetadata as string;
  const { data } = await supabaseRest(
    "GET",
    `org_subscriptions?external_sub_id=eq.${subscription.id}&select=org_id&limit=1`,
  );
  const rows = data as Array<{ org_id: string }>;
  return rows[0]?.org_id ?? null;
}

async function upsertFromStripeSubscription(subscription: any): Promise<void> {
  const orgId = await orgIdForSubscription(subscription);
  if (!orgId) return;
  const existing = await getSubscription(orgId).catch(() => null);
  const row: SubscriptionRow = {
    org_id: orgId,
    provider: "stripe",
    status: mapSubscriptionStatus(subscription.status),
    plan_tier:
      subscription.metadata?.plan_tier ??
      existing?.plan_tier ??
      subscription.items?.data?.[0]?.price?.id ??
      null,
    seat_limit: existing?.seat_limit ?? null,
    current_period_end: periodEndIso(subscription),
    external_customer_id:
      typeof subscription.customer === "string"
        ? subscription.customer
        : existing?.external_customer_id ?? null,
    external_sub_id: subscription.id,
    updated_at: new Date().toISOString(),
  };
  await upsertSubscription(row);
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export async function handler(
  event: NetlifyEvent,
): Promise<NetlifyResponse> {
  if (event.httpMethod !== "POST") return json(405, { error: "method_not_allowed" });
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const signature = event.headers["stripe-signature"];
  if (!webhookSecret || !signature) {
    return json(503, { error: "webhook_not_configured" });
  }

  const rawBody = event.isBase64Encoded && event.body
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body ?? "";

  try {
    const stripe = await createStripeClient();
    const stripeEvent = stripe.webhooks.constructEvent(
      rawBody,
      signature,
      webhookSecret,
    );

    switch (stripeEvent.type) {
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
        await upsertFromStripeSubscription(stripeEvent.data.object);
        break;
      case "checkout.session.completed": {
        const session = stripeEvent.data.object;
        const orgId =
          session.metadata?.org_id ?? session.client_reference_id;
        if (orgId && session.subscription) {
          const subscription = await stripe.subscriptions.retrieve(
            session.subscription,
          );
          await upsertFromStripeSubscription({
            ...subscription,
            metadata: { ...(subscription.metadata ?? {}), org_id: orgId },
          });
        }
        break;
      }
      default:
        break;
    }
    return json(200, { received: true });
  } catch (err) {
    // Signature failures must not be acknowledged as success.
    console.error("stripe-webhook failed", err);
    return json(400, { error: "webhook_verification_failed" });
  }
}
