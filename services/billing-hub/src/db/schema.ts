import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/**
 * The hub's own database: payment routing only, no product data (docs/BUILD_SPEC.md, 13.2).
 */

export const checkouts = sqliteTable(
  "checkouts",
  {
    reference: text("reference").primaryKey(),
    product: text("product").notNull(),
    orgId: text("org_id").notNull(),
    planKey: text("plan_key"),
    oneOffKey: text("one_off_key"),
    currency: text("currency").notNull(),
    amountMinor: integer("amount_minor").notNull(),
    provider: text("provider").notNull(),
    env: text("env").notNull(),
    /** Provider's own ID for the checkout (Stripe session ID). */
    providerRef: text("provider_ref"),
    customerRef: text("customer_ref"),
    subscriptionRef: text("subscription_ref"),
    customerEmail: text("customer_email").notNull(),
    returnUrl: text("return_url").notNull(),
    status: text("status").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("checkouts_customer").on(t.provider, t.customerRef)],
);

export const subscriptions = sqliteTable(
  "subscriptions",
  {
    provider: text("provider").notNull(),
    subscriptionRef: text("subscription_ref").notNull(),
    customerRef: text("customer_ref"),
    product: text("product").notNull(),
    orgId: text("org_id").notNull(),
    planKey: text("plan_key").notNull(),
    /** Last known state (the fake provider's only state; a cache for real providers). */
    status: text("status").notNull(),
    periodEnd: text("period_end"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("subscriptions_provider_ref").on(t.provider, t.subscriptionRef),
    index("subscriptions_product_org").on(t.product, t.orgId),
  ],
);

export const providerPlans = sqliteTable(
  "provider_plans",
  {
    env: text("env").notNull(),
    product: text("product").notNull(),
    planKey: text("plan_key").notNull(),
    currency: text("currency").notNull(),
    provider: text("provider").notNull(),
    providerPlanId: text("provider_plan_id").notNull(),
    amountMinor: integer("amount_minor").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [uniqueIndex("provider_plans_key").on(t.env, t.product, t.planKey, t.currency)],
);

export const events = sqliteTable(
  "events",
  {
    /** `<provider>:<provider event id>`. */
    id: text("id").primaryKey(),
    provider: text("provider").notNull(),
    type: text("type").notNull(),
    product: text("product"),
    orgId: text("org_id"),
    /** pending → delivered | retrying → failed; parked (unknown product or org); ignored. */
    status: text("status").notNull(),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    nextAttemptAt: text("next_attempt_at"),
    /** The translated BillingEvent (never the provider payload). */
    payload: text("payload", { mode: "json" }),
    createdAt: text("created_at").notNull(),
    deliveredAt: text("delivered_at"),
  },
  (t) => [index("events_status_next").on(t.status, t.nextAttemptAt)],
);

/**
 * Products registered with this hub (pnpm admin hub:register from each project): slug, name,
 * domains and plans. The hub serves products from many repositories, so its list lives here,
 * not in code.
 */
export const products = sqliteTable("products", {
  slug: text("slug").primaryKey(),
  name: text("name").notNull(),
  domains: text("domains", { mode: "json" }).notNull(),
  billing: text("billing", { mode: "json" }).notNull(),
  updatedAt: text("updated_at").notNull(),
});
