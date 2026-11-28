/** The hub's bindings and secrets. Payment keys exist here and nowhere else in the repo. */
export interface HubEnv {
  HUB_DB: D1Database;
  /** Which product domains events go to: "local", "staging" or "production". */
  HUB_ENV?: string;
  /** The hub's own public URL (fake checkout pages). */
  HUB_URL?: string;
  /** "true" replaces every provider with the fake one. Local development and tests only. */
  FAKE_PROVIDER?: string;
  PAYSTACK_SECRET_KEY?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  /** JSON map of product slug to base URL, overriding the registry (local development). */
  PRODUCT_URLS?: string;
  /** Enables /admin/* for tools/admin while set. */
  HUB_ADMIN_TOKEN?: string;
  /** Per-product event secrets: EVENT_SECRET_<SLUG_IN_CAPS_WITH_UNDERSCORES>. */
  [secret: `EVENT_SECRET_${string}`]: string | undefined;
}

export const eventSecretName = (product: string) =>
  `EVENT_SECRET_${product.toUpperCase().replace(/-/g, "_")}` as const;
