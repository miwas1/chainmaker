import type { BillingConfig, OneOff, Plan, Price, ProductConfig } from "@kit/core";

export type ProductEntry = Pick<ProductConfig, "slug" | "name" | "domains" | "billing">;
export type ProductRegistry = Record<string, ProductEntry>;

export type Offer =
  | { kind: "plan"; plan: Plan; price: Price; billing: BillingConfig }
  | { kind: "one_off"; oneOff: OneOff; price: Price; billing: BillingConfig };

/** The plan or one-off and its price in the requested currency. */
export function findOffer(
  entry: ProductEntry | undefined,
  args: { planKey?: string | null; oneOffKey?: string | null; currency: string },
): Offer | null {
  const billing = entry?.billing;
  if (!billing) return null;
  if (args.planKey) {
    const plan = billing.plans.find((p) => p.key === args.planKey);
    const price = plan?.prices.find((p) => p.currency === args.currency);
    return plan && price ? { kind: "plan", plan, price, billing } : null;
  }
  const oneOff = billing.oneOff.find((o) => o.key === args.oneOffKey);
  const price = oneOff?.prices.find((p) => p.currency === args.currency);
  return oneOff && price ? { kind: "one_off", oneOff, price, billing } : null;
}
