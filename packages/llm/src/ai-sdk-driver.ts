import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import {
  APICallError,
  generateText,
  jsonSchema,
  type LanguageModel,
  type ModelMessage,
  NoObjectGeneratedError,
  Output,
} from "ai";
import type { LlmConfig } from "./config";
import type { Provider } from "./models";
import { gatewayRequestHeaders, providerEndpoint, strippingFetch } from "./transport";
import { type DriverRequest, type DriverResult, LlmCallError, type ModelDriver } from "./types";

export interface AiSdkDriverOptions {
  /** Injected for tests (captures URLs and headers) and for runtimes with a custom fetch. */
  fetch?: typeof fetch;
}

function toMessages(request: DriverRequest): ModelMessage[] {
  return [
    {
      role: "user",
      content: request.parts.map((part) =>
        part.type === "text"
          ? { type: "text" as const, text: part.text }
          : {
              type: "file" as const,
              mediaType: part.mediaType,
              data: part.data,
              ...(part.filename ? { filename: part.filename } : {}),
            },
      ),
    },
  ];
}

function classify(error: unknown): LlmCallError {
  if (error instanceof LlmCallError) return error;
  if (APICallError.isInstance(error)) {
    const status = error.statusCode;
    if (status === 429) return new LlmCallError("rate limited", "rate_limit", true, status);
    if (status === 401 || status === 403)
      return new LlmCallError("unauthorised", "auth", false, status);
    if (status !== undefined && status >= 500)
      return new LlmCallError("provider error", "provider", true, status);
    if (status !== undefined && status >= 400)
      return new LlmCallError("bad request", "bad_request", false, status);
    return new LlmCallError("provider call failed", "provider", error.isRetryable, status);
  }
  const name = error instanceof Error ? error.name : "";
  if (name === "AbortError" || name === "TimeoutError") {
    return new LlmCallError("timed out", "timeout", true);
  }
  return new LlmCallError(
    error instanceof Error ? error.message : "unknown error",
    "network",
    true,
  );
}

/** Production driver: one AI SDK `generateText` call through the configured transport. */
export function createAiSdkDriver(
  config: LlmConfig,
  options: AiSdkDriverOptions = {},
): ModelDriver {
  const baseFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const providers = new Map<Provider, (modelId: string) => LanguageModel>();

  const providerFor = (provider: Provider) => {
    let factory = providers.get(provider);
    if (!factory) {
      const endpoint = providerEndpoint(config, provider);
      const settings = {
        baseURL: endpoint.baseURL,
        apiKey: endpoint.apiKey,
        headers: endpoint.headers,
        fetch: strippingFetch(endpoint.stripHeaders, baseFetch),
      };
      const instance =
        provider === "anthropic" ? createAnthropic(settings) : createGoogle(settings);
      factory = (modelId: string) => instance(modelId);
      providers.set(provider, factory);
    }
    return factory;
  };

  return {
    async call(request: DriverRequest): Promise<DriverResult> {
      const model = providerFor(request.provider)(request.modelId);
      const common = {
        model,
        system: request.system,
        messages: toMessages(request),
        maxOutputTokens: request.maxOutputTokens,
        maxRetries: 0,
        timeout: request.timeoutMs,
        headers: gatewayRequestHeaders(config, request.meta, request.cacheKey),
      };
      try {
        if (request.jsonSchema) {
          const result = await generateText({
            ...common,
            output: Output.object({ schema: jsonSchema(request.jsonSchema) }),
          });
          return {
            object: result.output,
            inputTokens: result.usage.inputTokens ?? 0,
            outputTokens: result.usage.outputTokens ?? 0,
            gatewayLogId: result.response.headers?.["cf-aig-log-id"],
          };
        }
        const result = await generateText(common);
        return {
          text: result.text,
          inputTokens: result.usage.inputTokens ?? 0,
          outputTokens: result.usage.outputTokens ?? 0,
          gatewayLogId: result.response.headers?.["cf-aig-log-id"],
        };
      } catch (error) {
        // Unparseable or schema-invalid output is not a provider failure: hand the text back so
        // the caller can run schema repair.
        if (NoObjectGeneratedError.isInstance(error)) {
          return {
            text: error.text ?? "",
            inputTokens: error.usage?.inputTokens ?? 0,
            outputTokens: error.usage?.outputTokens ?? 0,
          };
        }
        throw classify(error);
      }
    },
  };
}
