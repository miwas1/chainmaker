import type { LlmEnv } from "@kit/llm";

/**
 * Bindings and variables of a product Worker (docs/BUILD_SPEC.md, Appendix B).
 * @provisional
 */
export interface KitEnv extends LlmEnv {
  DB: D1Database;
  FILES: R2Bucket;
  RUN_WORKFLOW: Workflow<RunParams>;
  ASSETS?: Fetcher;
  APP_URL?: string;
  /** "replay" serves recorded model responses (local development and tests only). */
  LLM_MODE?: string;
  /** "true" signs every request in as the seeded development org. Local only; never in production. */
  DEV_AUTH?: string;
  /** Default currency for the seeded development org. */
  DEV_CURRENCY?: string;
  /** Session signing secret (Better Auth). */
  AUTH_SECRET?: string;
  /** "off" disables auth rate limits (tests only). */
  AUTH_RATE_LIMIT?: string;
  /** Outbound mail from the product's domain (Cloudflare Email Service). */
  EMAIL?: SendEmail;
  MAIL_FROM?: string;
  /**
   * Inbound email: the only domain intake addresses live on, e.g. "in.orders.example.com".
   * Mail to any other domain is rejected. Unset locally (any domain is accepted).
   */
  EMAIL_INTAKE_DOMAIN?: string;
  /** "false" skips the DMARC check on inbound mail (local development and tests only). */
  EMAIL_REQUIRE_DMARC?: string;
  /**
   * The billing hub's internal API (service binding to services/billing-hub with
   * `props: { product: "<slug>" }`, so the hub knows which product is calling).
   */
  BILLING?: HubBinding;
  /** Verifies events the hub delivers to /api/billing/events. Same value as the hub's secret for this product. */
  HUB_EVENT_SECRET?: string;
  /** Enables /api/admin/* for the operator CLI (tools/admin). Unset: those routes do not exist. */
  ADMIN_TOKEN?: string;
}

/** The hub's RPC methods as a product calls them over the service binding. */
export type HubBinding = import("@kit/billing").HubClient;

export interface RunParams {
  orgId: string;
  runId: string;
  /** Set for an in-app replay set run instead of a document run. */
  evalResultId?: string;
}
