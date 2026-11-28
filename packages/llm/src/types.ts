import type { ModelRef, Provider, Tier } from "./models";
import type { CallMeta } from "./transport";

/** Inputs to a model call. Spreadsheets are sent as text with row numbers, never as images. */
export type Part =
  | { type: "text"; text: string }
  | { type: "file"; mediaType: string; data: Uint8Array; filename?: string };

/** What a driver is asked to do: one call to one model. */
export interface DriverRequest {
  provider: Provider;
  modelId: string;
  system: string;
  parts: Part[];
  /** JSON Schema for structured output; absent for plain text. */
  jsonSchema?: Record<string, unknown>;
  maxOutputTokens: number;
  timeoutMs: number;
  meta: CallMeta;
  /** Gateway cache key; only sent when gateway caching is enabled. */
  cacheKey?: string;
}

/** Raw, unvalidated result of one call. */
export interface DriverResult {
  /** Parsed object when the call asked for structured output and the model returned JSON. */
  object?: unknown;
  /** Raw text (plain text calls, or unparseable structured output kept for repair). */
  text?: string;
  inputTokens: number;
  outputTokens: number;
  gatewayLogId?: string;
}

/** Performs one model call. The AI SDK driver is the production implementation. */
export interface ModelDriver {
  call(request: DriverRequest): Promise<DriverResult>;
}

export type LlmErrorKind =
  | "rate_limit"
  | "timeout"
  | "provider"
  | "network"
  | "auth"
  | "bad_request";

/** A provider-side failure. `retryable` decides between backoff/fallback and failing fast. */
export class LlmCallError extends Error {
  constructor(
    message: string,
    readonly kind: LlmErrorKind,
    readonly retryable: boolean,
    readonly status?: number,
  ) {
    super(message);
    this.name = "LlmCallError";
  }
}

/** Every model, primary and fallback, failed. The pipeline marks the run failed with a retry. */
export class LlmUnavailableError extends Error {
  constructor(
    message: string,
    readonly attempts: { model: ModelRef; kind: LlmErrorKind; message: string }[],
  ) {
    super(message);
    this.name = "LlmUnavailableError";
  }
}

/** One record per model call, written to `llm_calls` by the server. */
export interface UsageRecord {
  callId: string;
  /** Groups the calls (attempts, repair, fallback) made for one extract/generate. */
  requestId: string;
  tier: Tier;
  provider: Provider;
  model: ModelRef;
  transport: "gateway" | "direct";
  step: string;
  orgId?: string;
  runId?: string;
  inputTokens: number;
  outputTokens: number;
  /** Integer micro-USD from the price table; null when the model has no price entry. */
  costMicroUsd: number | null;
  latencyMs: number;
  ok: boolean;
  errorKind?: LlmErrorKind | "schema_invalid";
  gatewayLogId?: string;
  /** Served from the recording cache rather than a live call. */
  fromCache: boolean;
  startedAt: string;
}

export interface Logger {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
}

export const silentLogger: Logger = { info() {}, warn() {}, error() {} };
