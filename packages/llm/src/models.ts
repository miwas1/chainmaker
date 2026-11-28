/**
 * The only file in the repo that names model IDs. Packs ask for a tier; this file maps tiers to
 * models and holds prices and provider limits.
 *
 * Model IDs checked on 2026-11-28 against:
 * - https://platform.claude.com/docs/en/about-claude/models/overview
 * - https://ai.google.dev/gemini-api/docs/models
 * They have NOT yet been checked against the providers' model-list endpoints (needs API keys);
 * run `pnpm llm:smoke` once keys exist.
 */

export type Provider = "anthropic" | "google";
export type Tier = "fast" | "balanced" | "deep";
export const TIERS: readonly Tier[] = ["fast", "balanced", "deep"] as const;

/** `provider:model`, e.g. the value of LLM_TIER_OVERRIDES entries. */
export type ModelRef = `${Provider}:${string}`;

export interface TierModels {
  primary: ModelRef;
  fallback: ModelRef;
}

/** Starting defaults (docs/BUILD_SPEC.md, section 6.3). Replay tests decide the real mapping. */
export const DEFAULT_TIERS: Record<Tier, TierModels> = {
  fast: { primary: "google:gemini-3.5-flash-lite", fallback: "anthropic:claude-haiku-5-5" },
  balanced: { primary: "anthropic:claude-sonnet-5-5", fallback: "google:gemini-3.8-flash" },
  deep: { primary: "anthropic:claude-opus-5-5", fallback: "google:gemini-4-argon" },
};

/** Per-call timeout by tier, in milliseconds. */
export const TIER_TIMEOUT_MS: Record<Tier, number> = {
  fast: 30_000,
  balanced: 120_000,
  deep: 300_000,
};

/** Maximum output tokens requested per call, by tier. */
export const TIER_MAX_OUTPUT_TOKENS: Record<Tier, number> = {
  fast: 4_096,
  balanced: 16_000,
  deep: 32_000,
};

/** USD per million tokens. A price applies from `from` (inclusive) until the next entry. */
export interface PricePoint {
  from: string;
  inputPerMTok: number;
  outputPerMTok: number;
  /** Higher prices for prompts above a token threshold (e.g. Claude Haiku 5.5 over 100k). */
  longPrompt?: { aboveTokens: number; inputPerMTok: number; outputPerMTok: number };
}

/**
 * Prices checked on 2026-11-28 against
 * https://platform.claude.com/docs/en/about-claude/pricing and
 * https://ai.google.dev/gemini-api/docs/pricing (standard, non-batch, global routing).
 */
export const PRICES: Record<ModelRef, PricePoint[]> = {
  "anthropic:claude-opus-5-5": [{ from: "2026-01-01", inputPerMTok: 4, outputPerMTok: 20 }],
  "anthropic:claude-sonnet-5-5": [{ from: "2026-01-01", inputPerMTok: 2, outputPerMTok: 10 }],
  "anthropic:claude-haiku-5-5": [
    {
      from: "2026-01-01",
      inputPerMTok: 0.1,
      outputPerMTok: 0.5,
      longPrompt: { aboveTokens: 100_000, inputPerMTok: 0.5, outputPerMTok: 2.5 },
    },
  ],
  "google:gemini-3.5-flash-lite": [{ from: "2026-01-01", inputPerMTok: 0.3, outputPerMTok: 2.5 }],
  "google:gemini-3.8-flash": [
    { from: "2026-01-01", inputPerMTok: 0.75, outputPerMTok: 3.75 },
    { from: "2027-01-01", inputPerMTok: 1.5, outputPerMTok: 7.5 },
  ],
  "google:gemini-4-argon": [
    { from: "2026-01-01", inputPerMTok: 2, outputPerMTok: 10 },
    { from: "2026-12-01", inputPerMTok: 4, outputPerMTok: 20 },
  ],
};

/** Provider input limits, checked on 2026-11-28. Documents above them are split by page range. */
export interface ProviderLimits {
  maxPdfPages: number;
  maxFileBytes: number;
  maxRequestBytes: number;
}

export const PROVIDER_LIMITS: Record<Provider, ProviderLimits> = {
  // https://platform.claude.com/docs/en/build-with-claude/pdf-support: 600 pages, or 100 when the
  // request's context window is under 1M tokens; 128 MB request on the first-party API.
  // We use the stricter page limit so every Claude model qualifies.
  anthropic: {
    maxPdfPages: 100,
    maxFileBytes: 32 * 1024 * 1024,
    maxRequestBytes: 128 * 1024 * 1024,
  },
  // https://ai.google.dev/gemini-api/docs/document-processing: 50 MB per file, 1,000 pages.
  google: { maxPdfPages: 1_000, maxFileBytes: 50 * 1024 * 1024, maxRequestBytes: 50 * 1024 * 1024 },
};

export function parseModelRef(ref: string): { provider: Provider; modelId: string } {
  const index = ref.indexOf(":");
  const provider = ref.slice(0, index);
  const modelId = ref.slice(index + 1);
  if (index <= 0 || !modelId || (provider !== "anthropic" && provider !== "google")) {
    throw new Error(
      `Invalid model reference "${ref}": use provider:model with anthropic or google`,
    );
  }
  return { provider, modelId };
}

/** Cost of a call in integer micro-USD (1e-6 USD). USD per MTok equals micro-USD per token. */
export function costMicroUsd(
  model: ModelRef,
  inputTokens: number,
  outputTokens: number,
  onDate: string,
): number | null {
  const points = PRICES[model];
  if (!points) return null;
  const point = [...points].reverse().find((p) => p.from <= onDate) ?? points[0];
  if (!point) return null;
  const long =
    point.longPrompt && inputTokens > point.longPrompt.aboveTokens ? point.longPrompt : null;
  const inRate = long ? long.inputPerMTok : point.inputPerMTok;
  const outRate = long ? long.outputPerMTok : point.outputPerMTok;
  return Math.round(inputTokens * inRate + outputTokens * outRate);
}
