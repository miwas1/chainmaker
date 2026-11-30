import {
  BillingConfigSchema,
  type OneOff,
  type Plan,
  type Price,
  ProductConfigSchema,
} from "@kit/core";
import { drizzle } from "drizzle-orm/d1";
import { z } from "zod";
import * as t from "./db/schema";

/**
 * What a product registers with the hub (pnpm admin hub:register): the parts of its
 * product.config.ts the hub needs. Validated with the kit's own schemas.
 */
export const RegistrationSchema = z.object({
  slug: ProductConfigSchema.shape.slug,
  name: ProductConfigSchema.shape.name,
  domains: ProductConfigSchema.shape.domains,
  billing: BillingConfigSchema,
});

export type ProductEntry = z.output<typeof RegistrationSchema>;
export type ProductRegistry = Record<string, ProductEntry>;

/** Every registered product. Rows that no longer validate are skipped and logged. */
export async function loadRegistry(hubDb: D1Database): Promise<ProductRegistry> {
  const db = drizzle(hubDb, { schema: t });
  const rows = await db.select().from(t.products);
  const out: ProductRegistry = {};
  for (const row of rows) {
    const parsed = RegistrationSchema.safeParse({
      slug: row.slug,
      name: row.name,
      domains: row.domains,
      billing: row.billing,
    });
    if (parsed.success) out[row.slug] = parsed.data;
    else
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "registry.invalid_entry",
          service: "billing-hub",
          product: row.slug,
        }),
      );
  }
  return out;
}

export type Offer =
  | { kind: "plan"; plan: Plan; price: Price; billing: ProductEntry["billing"] }
  | { kind: "one_off"; oneOff: OneOff; price: Price; billing: ProductEntry["billing"] };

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
