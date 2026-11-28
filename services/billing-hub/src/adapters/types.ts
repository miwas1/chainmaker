/**
 * One interface for Paystack, Stripe and the fake provider. Adapters speak provider; the hub
 * turns their normalised events into BillingEvents.
 */
export type ProviderId = "paystack" | "stripe" | "fake";

export interface CheckoutArgs {
  reference: string;
  mode: "subscription" | "payment";
  email: string;
  amountMinor: number;
  currency: string;
  interval: "monthly" | "yearly" | null;
  /** Plan or price ID at the provider (from provider_plans). Required by real providers. */
  providerPlanId: string | null;
  /** Where the provider sends the customer back, with `reference` already added. */
  returnUrl: string;
  metadata: Record<string, string>;
}

export interface ConfirmArgs {
  reference: string;
  providerRef: string | null;
  interval: "monthly" | "yearly" | null;
  providerPlanId: string | null;
}

export interface ConfirmOutcome {
  status: "paid" | "pending" | "failed";
  subscriptionRef: string | null;
  customerRef: string | null;
  periodEnd: string | null;
  amount: { amountMinor: number; currency: string } | null;
}

export interface ProviderState {
  status: "active" | "past_due" | "will_not_renew" | "ended";
  periodEnd: string | null;
}

/** A provider webhook, normalised. `id` is unique per provider event. */
export interface ProviderEvent {
  id: string;
  kind:
    | "checkout_paid"
    | "subscription_created"
    | "renewed"
    | "payment_failed"
    | "will_not_renew"
    | "ended"
    | "refunded"
    | "ignored";
  reference: string | null;
  subscriptionRef: string | null;
  customerRef: string | null;
  providerPlanId: string | null;
  periodEnd: string | null;
  amount: { amountMinor: number; currency: string } | null;
  occurredAt: string;
}

export interface ProviderAdapter {
  id: ProviderId;
  createCheckout(args: CheckoutArgs): Promise<{ url: string; providerRef: string | null }>;
  confirmCheckout(args: ConfirmArgs): Promise<ConfirmOutcome>;
  manageLink(args: {
    subscriptionRef: string;
    customerRef: string | null;
    returnUrl: string;
  }): Promise<string | null>;
  getState(args: { subscriptionRef: string }): Promise<ProviderState | null>;
  /** Checks the signature on the raw body. Never parse before this returns true. */
  verifyWebhook(headers: Headers, rawBody: string): Promise<boolean>;
  parseWebhook(rawBody: string): ProviderEvent[];
  /** Creates the plan or price at the provider and returns its ID. */
  syncPlan(args: {
    product: string;
    key: string;
    name: string;
    amountMinor: number;
    currency: string;
    interval: "monthly" | "yearly" | null;
  }): Promise<string>;
}

export const emptyEvent = (id: string, occurredAt: string): ProviderEvent => ({
  id,
  kind: "ignored",
  reference: null,
  subscriptionRef: null,
  customerRef: null,
  providerPlanId: null,
  periodEnd: null,
  amount: null,
  occurredAt,
});

export function addInterval(from: Date, interval: "monthly" | "yearly" | null): string {
  const d = new Date(from);
  if (interval === "yearly") d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString();
}

export async function hmacHex(
  algorithm: "SHA-256" | "SHA-512",
  secret: string,
  message: string,
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: algorithm },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
