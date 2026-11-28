import type { BillingEvent } from "./events";

/**
 * The hub's internal API as products see it (docs/BUILD_SPEC.md, section 13.2). The product
 * identity comes from the service binding, not from the arguments.
 */
export interface CheckoutRequest {
  orgId: string;
  planKey?: string;
  oneOffKey?: string;
  currency: string;
  customerEmail: string;
  /** Where the provider sends the customer back; the hub adds `reference`. */
  returnUrl: string;
}

export interface CheckoutResponse {
  url: string;
  reference: string;
}

export interface ConfirmResult {
  status: "paid" | "pending" | "failed" | "unknown";
  /** The translated event to apply when paid (same shape as a delivered event). */
  event: BillingEvent | null;
}

export interface SubscriptionState {
  status: "active" | "past_due" | "will_not_renew" | "ended" | "none";
  planKey: string | null;
  periodEnd: string | null;
  subscriptionRef: string | null;
}

export interface HubClient {
  createCheckout(request: CheckoutRequest): Promise<CheckoutResponse>;
  confirmCheckout(reference: string): Promise<ConfirmResult>;
  getManageLink(orgId: string): Promise<{ url: string | null }>;
  getState(orgId: string): Promise<SubscriptionState>;
}
