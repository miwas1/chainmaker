import { addInterval, type ProviderAdapter } from "./types";

/**
 * The fake provider (local development and tests): a stand-in checkout page on the hub, and
 * events emitted through the hub's own /fake routes. It never touches the network. Its state
 * lives in the hub's checkouts and subscriptions rows.
 */
export function fakeAdapter(hubUrl: string, store: FakeStore): ProviderAdapter {
  return {
    id: "fake",
    async createCheckout(args) {
      return {
        url: `${hubUrl}/fake/checkout/${encodeURIComponent(args.reference)}`,
        providerRef: null,
      };
    },
    async confirmCheckout(args) {
      const state = await store.checkout(args.reference);
      if (!state || state.status === "open")
        return {
          status: "pending",
          subscriptionRef: null,
          customerRef: null,
          periodEnd: null,
          amount: null,
        };
      if (state.status === "failed")
        return {
          status: "failed",
          subscriptionRef: null,
          customerRef: null,
          periodEnd: null,
          amount: null,
        };
      return {
        status: "paid",
        subscriptionRef: state.subscriptionRef,
        customerRef: state.customerRef,
        periodEnd: state.subscriptionRef
          ? (state.periodEnd ?? addInterval(new Date(), args.interval))
          : null,
        amount: state.amount,
      };
    },
    async manageLink(args) {
      return `${hubUrl}/fake/manage/${encodeURIComponent(args.subscriptionRef)}`;
    },
    async getState(args) {
      return store.subscription(args.subscriptionRef);
    },
    // Fake events never arrive as webhooks; they are emitted by the hub's /fake routes.
    async verifyWebhook() {
      return false;
    },
    parseWebhook() {
      return [];
    },
    async syncPlan(args) {
      return `fake_${args.product}_${args.key}_${args.currency.toLowerCase()}`;
    },
  };
}

export interface FakeStore {
  checkout(reference: string): Promise<{
    status: string;
    subscriptionRef: string | null;
    customerRef: string | null;
    periodEnd: string | null;
    amount: { amountMinor: number; currency: string } | null;
  } | null>;
  subscription(ref: string): Promise<{
    status: "active" | "past_due" | "will_not_renew" | "ended";
    periodEnd: string | null;
  } | null>;
}
