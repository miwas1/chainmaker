import { z } from "zod";

/** Plans and prices in product.config.ts (docs/BUILD_SPEC.md, section 13.3). */

const key = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, "use a lowercase key such as firm or pilot");

export const PriceSchema = z
  .object({
    /** ISO 4217 code. The org's billing currency picks the price. */
    currency: z.string().regex(/^[A-Z]{3}$/, "use an ISO currency code such as NGN or USD"),
    /** Integer minor units (kobo, cents). */
    amountMinor: z.number().int().positive(),
    provider: z.enum(["paystack", "stripe"]),
  })
  .strict();

export const LimitsSchema = z
  .object({
    runsPerPeriod: z.number().int().positive().nullable().optional(),
    pagesPerPeriod: z.number().int().positive().nullable().optional(),
    seats: z.number().int().positive().nullable().optional(),
  })
  .strict();

const uniqueCurrencies = (prices: z.infer<typeof PriceSchema>[]) =>
  new Set(prices.map((p) => p.currency)).size === prices.length;

export const PlanSchema = z
  .object({
    key,
    name: z.string().min(1).max(60),
    interval: z.enum(["monthly", "yearly"]),
    limits: LimitsSchema,
    prices: z.array(PriceSchema).min(1).refine(uniqueCurrencies, "one price per currency"),
  })
  .strict();

export const OneOffSchema = z
  .object({
    key,
    name: z.string().min(1).max(60),
    prices: z.array(PriceSchema).min(1).refine(uniqueCurrencies, "one price per currency"),
    /** Access a paid one-off grants, e.g. a pilot: this plan's limits for this many days. */
    grants: z.object({ plan: key, days: z.number().int().positive() }).strict().optional(),
  })
  .strict();

export const BillingConfigSchema = z
  .object({
    trial: z.object({ days: z.number().int().min(0).max(90), limits: LimitsSchema }).strict(),
    /** Days of full access after a failed renewal before the org becomes read-only. */
    graceDays: z.number().int().min(0).max(30),
    plans: z.array(PlanSchema).min(1),
    oneOff: z.array(OneOffSchema).default([]),
  })
  .strict()
  .superRefine((b, ctx) => {
    const keys = [...b.plans.map((p) => p.key), ...b.oneOff.map((o) => o.key)];
    if (new Set(keys).size !== keys.length)
      ctx.addIssue({ code: "custom", message: "plan and one-off keys must be unique" });
    for (const o of b.oneOff)
      if (o.grants && !b.plans.some((p) => p.key === o.grants?.plan))
        ctx.addIssue({
          code: "custom",
          message: `one-off ${o.key} grants unknown plan ${o.grants.plan}`,
        });
  });

export type Price = z.output<typeof PriceSchema>;
export type Limits = z.output<typeof LimitsSchema>;
export type Plan = z.output<typeof PlanSchema>;
export type OneOff = z.output<typeof OneOffSchema>;
export type BillingConfig = z.output<typeof BillingConfigSchema>;
