import {
  type BillingEvent,
  type BillingEventInput,
  BillingEventSchema,
  type HubClient,
  SIGNATURE_HEADER,
  type SubscriptionState,
  signEvent,
} from "@kit/billing";

/**
 * An in-memory stand-in for the billing hub's internal API, for product tests (the real hub,
 * with its fake provider, is tested in services/billing-hub). A test clock moves time.
 * @provisional
 */
export function createTestClock() {
  let offsetMs = 0;
  return {
    now: () => new Date(Date.now() + offsetMs),
    advanceDays(days: number) {
      offsetMs += days * 86_400_000;
    },
    reset() {
      offsetMs = 0;
    },
  };
}

export function createFakeHub(options: { product: string; now?: () => Date }) {
  const now = options.now ?? (() => new Date());
  const checkouts = new Map<
    string,
    { orgId: string; planKey?: string; oneOffKey?: string; currency: string; paid: boolean }
  >();
  const states = new Map<string, SubscriptionState>();
  let n = 0;

  const client: HubClient = {
    async createCheckout(request) {
      const reference = `fake_ref_${++n}`;
      checkouts.set(reference, { ...request, paid: false });
      return { url: `https://hub.test/fake/checkout/${reference}`, reference };
    },
    async confirmCheckout(reference) {
      const c = checkouts.get(reference);
      if (!c) return { status: "unknown", event: null };
      if (!c.paid) return { status: "pending", event: null };
      const periodEnd = c.planKey
        ? new Date(now().getTime() + 30 * 86_400_000).toISOString()
        : null;
      const subscriptionRef = c.planKey ? `fake_sub_${reference}` : null;
      if (subscriptionRef)
        states.set(c.orgId, {
          status: "active",
          planKey: c.planKey ?? null,
          periodEnd,
          subscriptionRef,
        });
      return {
        status: "paid",
        event: BillingEventSchema.parse({
          id: `confirm:${reference}`,
          type: c.planKey ? "checkout.completed" : "payment.succeeded",
          product: options.product,
          orgId: c.orgId,
          occurredAt: now().toISOString(),
          provider: "fake",
          planKey: c.planKey ?? null,
          oneOffKey: c.oneOffKey ?? null,
          periodEnd,
          reference,
          subscriptionRef,
        }),
      };
    },
    async getManageLink() {
      return { url: "https://hub.test/fake/manage" };
    },
    async getState(orgId) {
      return (
        states.get(orgId) ?? {
          status: "none",
          planKey: null,
          periodEnd: null,
          subscriptionRef: null,
        }
      );
    },
  };

  return {
    client,
    /** The customer pays on the stand-in checkout page. */
    pay(reference: string) {
      const c = checkouts.get(reference);
      if (c) c.paid = true;
    },
    /** What the provider would now report, for reconciliation tests. */
    setState(orgId: string, state: SubscriptionState) {
      states.set(orgId, state);
    },
    stateOf: (orgId: string) => states.get(orgId),
    /** A hub event for this product. */
    event(
      input: Omit<BillingEventInput, "product" | "provider" | "occurredAt"> & {
        occurredAt?: string;
      },
    ): BillingEvent {
      return BillingEventSchema.parse({
        product: options.product,
        provider: "fake",
        occurredAt: now().toISOString(),
        ...input,
      });
    },
  };
}

/** A POST to /api/billing/events, signed the way the hub signs. */
export async function signedEventRequest(
  origin: string,
  secret: string,
  event: unknown,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<Request> {
  const body = JSON.stringify(event);
  return new Request(`${origin}/api/billing/events`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [SIGNATURE_HEADER]: await signEvent(secret, body, nowSeconds),
    },
    body,
  });
}
