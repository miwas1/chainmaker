import { z } from "zod";

/**
 * The kit's own billing event shape (docs/BUILD_SPEC.md, section 13.2). The hub translates
 * provider webhooks into these, so products never see provider payloads.
 */
export const BILLING_EVENT_TYPES = [
  "checkout.completed",
  "subscription.started",
  "subscription.renewed",
  "subscription.payment_failed",
  "subscription.will_not_renew",
  "subscription.ended",
  "payment.succeeded",
  "payment.refunded",
] as const;

export type BillingEventType = (typeof BILLING_EVENT_TYPES)[number];
export type ProviderName = "paystack" | "stripe" | "fake";

export const BillingEventSchema = z.object({
  /** Unique per event; products apply each ID once. */
  id: z.string().min(1).max(200),
  type: z.enum(BILLING_EVENT_TYPES),
  product: z.string().min(1),
  orgId: z.string().min(1),
  occurredAt: z.string().datetime(),
  provider: z.enum(["paystack", "stripe", "fake"]),
  planKey: z.string().nullable().default(null),
  oneOffKey: z.string().nullable().default(null),
  /** Paid-up until (subscriptions). */
  periodEnd: z.string().datetime().nullable().default(null),
  /** Checkout reference, or the provider's charge or invoice reference. */
  reference: z.string().nullable().default(null),
  /** Provider subscription ID or code. */
  subscriptionRef: z.string().nullable().default(null),
  amount: z
    .object({ amountMinor: z.number().int(), currency: z.string().regex(/^[A-Z]{3}$/) })
    .nullable()
    .default(null),
});

export type BillingEvent = z.output<typeof BillingEventSchema>;
export type BillingEventInput = z.input<typeof BillingEventSchema>;
