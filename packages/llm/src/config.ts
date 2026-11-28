import { z } from "zod";
import { DEFAULT_TIERS, type ModelRef, parseModelRef, type Tier, type TierModels } from "./models";

export type Transport = "gateway" | "direct";
export type GatewayKeys = "request" | "stored";

export interface LlmConfig {
  transport: Transport;
  /** Only used when transport is `gateway`. */
  gatewayKeys: GatewayKeys;
  accountId?: string;
  gatewayId?: string;
  gatewayToken?: string;
  anthropicApiKey?: string;
  geminiApiKey?: string;
  tiers: Record<Tier, TierModels>;
  /** Gateway payload logging (request and response bodies). Off by default. */
  logPayloads: boolean;
  /** Gateway response caching. Off by default; replay runs may turn it on. */
  cache: { enabled: boolean; ttlSeconds: number };
}

/** The environment variables that configure the model layer (docs/BUILD_SPEC.md, Appendix B). */
export interface LlmEnv {
  LLM_TRANSPORT?: string;
  LLM_GATEWAY_KEYS?: string;
  CF_ACCOUNT_ID?: string;
  AI_GATEWAY_ID?: string;
  CF_AIG_TOKEN?: string;
  ANTHROPIC_API_KEY?: string;
  GEMINI_API_KEY?: string;
  LLM_TIER_OVERRIDES?: string;
  GATEWAY_LOG_PAYLOADS?: string;
}

const modelRef = z
  .string()
  .refine((v) => {
    try {
      parseModelRef(v);
      return true;
    } catch {
      return false;
    }
  }, "use provider:model with anthropic or google")
  .transform((v) => v as ModelRef);

const overridesSchema = z.partialRecord(
  z.enum(["fast", "balanced", "deep"]),
  z.union([modelRef, z.object({ primary: modelRef.optional(), fallback: modelRef.optional() })]),
);

export type TierOverrides = z.input<typeof overridesSchema>;

export function applyTierOverrides(
  base: Record<Tier, TierModels>,
  overrides: TierOverrides | undefined,
): Record<Tier, TierModels> {
  const parsed = overridesSchema.parse(overrides ?? {});
  const result = structuredClone(base);
  for (const [tier, value] of Object.entries(parsed) as [Tier, ModelRef | Partial<TierModels>][]) {
    if (typeof value === "string") result[tier] = { ...result[tier], primary: value };
    else result[tier] = { ...result[tier], ...value };
  }
  return result;
}

/** Builds and validates the model config from Worker vars and secrets. Never logs secret values. */
export function llmConfigFromEnv(env: LlmEnv, extra: Partial<LlmConfig> = {}): LlmConfig {
  const transport = (env.LLM_TRANSPORT ?? "direct") as Transport;
  if (transport !== "gateway" && transport !== "direct") {
    throw new Error(`LLM_TRANSPORT must be "gateway" or "direct", got "${env.LLM_TRANSPORT}"`);
  }
  const gatewayKeys = (env.LLM_GATEWAY_KEYS ?? "request") as GatewayKeys;
  if (gatewayKeys !== "request" && gatewayKeys !== "stored") {
    throw new Error(
      `LLM_GATEWAY_KEYS must be "request" or "stored", got "${env.LLM_GATEWAY_KEYS}"`,
    );
  }
  let overrides: TierOverrides | undefined;
  if (env.LLM_TIER_OVERRIDES?.trim()) {
    try {
      overrides = JSON.parse(env.LLM_TIER_OVERRIDES) as TierOverrides;
    } catch {
      throw new Error("LLM_TIER_OVERRIDES must be a JSON object");
    }
  }
  const config: LlmConfig = {
    transport,
    gatewayKeys,
    accountId: env.CF_ACCOUNT_ID || undefined,
    gatewayId: env.AI_GATEWAY_ID || undefined,
    gatewayToken: env.CF_AIG_TOKEN || undefined,
    anthropicApiKey: env.ANTHROPIC_API_KEY || undefined,
    geminiApiKey: env.GEMINI_API_KEY || undefined,
    tiers: applyTierOverrides(DEFAULT_TIERS, overrides),
    logPayloads: env.GATEWAY_LOG_PAYLOADS === "true",
    cache: { enabled: false, ttlSeconds: 3600 },
    ...extra,
  };
  return config;
}

/** Lists what is missing for a provider under this config, e.g. ["ANTHROPIC_API_KEY"]. */
export function missingCredentials(config: LlmConfig, provider: "anthropic" | "google"): string[] {
  const missing: string[] = [];
  const needsProviderKey = config.transport === "direct" || config.gatewayKeys === "request";
  if (needsProviderKey) {
    if (provider === "anthropic" && !config.anthropicApiKey) missing.push("ANTHROPIC_API_KEY");
    if (provider === "google" && !config.geminiApiKey) missing.push("GEMINI_API_KEY");
  }
  if (config.transport === "gateway") {
    if (!config.accountId) missing.push("CF_ACCOUNT_ID");
    if (!config.gatewayId) missing.push("AI_GATEWAY_ID");
    if (!config.gatewayToken) missing.push("CF_AIG_TOKEN");
  }
  return missing;
}
