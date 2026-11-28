import type { LlmEnv } from "@kit/llm";

/**
 * Bindings and variables of a product Worker (docs/BUILD_SPEC.md, Appendix B).
 * @provisional Auth, email and billing bindings are added in Phases 5, 7 and 8.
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
}

export interface RunParams {
  orgId: string;
  runId: string;
}
