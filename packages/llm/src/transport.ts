import type { LlmConfig } from "./config";
import type { Provider } from "./models";

/** Metadata attached to every call; sent to the gateway as `cf-aig-metadata`. */
export interface CallMeta {
  orgId?: string;
  runId?: string;
  step: string;
  product?: string;
}

export interface ProviderEndpoint {
  /** Value for the AI SDK provider's `baseURL` (the SDK appends its own path after it). */
  baseURL: string;
  /** Value for the SDK's `apiKey`. A placeholder when the key must not be sent. */
  apiKey: string;
  /** Headers added to every request. */
  headers: Record<string, string>;
  /** Headers the SDK sets that must be removed before the request leaves (stored-key mode). */
  stripHeaders: string[];
}

const DIRECT_BASE: Record<Provider, string> = {
  anthropic: "https://api.anthropic.com/v1",
  google: "https://generativelanguage.googleapis.com/v1beta",
};

/** Gateway provider-native path segment, then the API version path each SDK expects. */
const GATEWAY_PATH: Record<Provider, string> = {
  anthropic: "anthropic/v1",
  google: "google-ai-studio/v1beta",
};

const KEY_HEADER: Record<Provider, string> = {
  anthropic: "x-api-key",
  google: "x-goog-api-key",
};

/** Placeholder passed to the SDK when the real key must not be sent; the header is stripped. */
export const STRIPPED_KEY_PLACEHOLDER = "stripped-by-kit";

export function gatewayBase(config: LlmConfig): string {
  if (!config.accountId || !config.gatewayId) {
    throw new Error("Gateway transport needs CF_ACCOUNT_ID and AI_GATEWAY_ID");
  }
  return `https://gateway.ai.cloudflare.com/v1/${encodeURIComponent(config.accountId)}/${encodeURIComponent(config.gatewayId)}`;
}

function providerKey(config: LlmConfig, provider: Provider): string | undefined {
  return provider === "anthropic" ? config.anthropicApiKey : config.geminiApiKey;
}

/**
 * Where a provider's calls go and which credentials they carry, for each of:
 * direct, gateway with the provider key in the request, and gateway with stored keys (BYOK or
 * Unified Billing). Header rules from the AI Gateway provider pages, checked 2026-11-28.
 */
export function providerEndpoint(config: LlmConfig, provider: Provider): ProviderEndpoint {
  if (config.transport === "direct") {
    const key = providerKey(config, provider);
    if (!key) throw new Error(`Missing API key for ${provider} (direct transport)`);
    return { baseURL: DIRECT_BASE[provider], apiKey: key, headers: {}, stripHeaders: [] };
  }

  if (!config.gatewayToken) throw new Error("Gateway transport needs CF_AIG_TOKEN");
  const baseURL = `${gatewayBase(config)}/${GATEWAY_PATH[provider]}`;
  const headers: Record<string, string> = {
    "cf-aig-authorization": `Bearer ${config.gatewayToken}`,
  };

  if (config.gatewayKeys === "request") {
    const key = providerKey(config, provider);
    if (!key) throw new Error(`Missing API key for ${provider} (gateway with request keys)`);
    return { baseURL, apiKey: key, headers, stripHeaders: [] };
  }

  // Stored keys: a real provider key in the request would bypass the stored key, so the SDK's
  // key header (and any bearer header) is removed before the request is sent.
  return {
    baseURL,
    apiKey: STRIPPED_KEY_PLACEHOLDER,
    headers,
    stripHeaders: [KEY_HEADER[provider], "authorization"],
  };
}

/** Per-request gateway headers: metadata, caching and payload logging. */
export function gatewayRequestHeaders(
  config: LlmConfig,
  meta: CallMeta,
  cacheKey?: string,
): Record<string, string> {
  if (config.transport !== "gateway") return {};
  const metadata: Record<string, string> = { step: meta.step };
  if (meta.orgId) metadata.orgId = meta.orgId;
  if (meta.runId) metadata.runId = meta.runId;
  if (meta.product) metadata.product = meta.product;
  const headers: Record<string, string> = {
    "cf-aig-metadata": JSON.stringify(metadata),
    "cf-aig-collect-log-payload": config.logPayloads ? "true" : "false",
  };
  if (config.cache.enabled && cacheKey) {
    headers["cf-aig-cache-key"] = cacheKey;
    headers["cf-aig-cache-ttl"] = String(config.cache.ttlSeconds);
  } else {
    headers["cf-aig-skip-cache"] = "true";
  }
  return headers;
}

/** Wraps fetch so headers listed in `strip` never leave the Worker. */
export function strippingFetch(strip: string[], base: typeof fetch = fetch): typeof fetch {
  if (strip.length === 0) return base;
  const lower = strip.map((h) => h.toLowerCase());
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    for (const name of lower) headers.delete(name);
    return base(input, { ...init, headers });
  }) as typeof fetch;
}
