import { z } from "zod";
import { createAiSdkDriver } from "./ai-sdk-driver";
import { type LlmConfig, missingCredentials } from "./config";
import {
  costMicroUsd,
  type ModelRef,
  PROVIDER_LIMITS,
  type ProviderLimits,
  parseModelRef,
  TIER_MAX_OUTPUT_TOKENS,
  TIER_TIMEOUT_MS,
  type Tier,
} from "./models";
import { type Recorder, RecordingMissError, recordingKey } from "./recorder";
import type { CallMeta } from "./transport";
import {
  type DriverRequest,
  type DriverResult,
  LlmCallError,
  type LlmErrorKind,
  LlmUnavailableError,
  type Logger,
  type ModelDriver,
  type Part,
  silentLogger,
  type UsageRecord,
} from "./types";

export interface LlmOptions {
  /** Live driver. Defaults to the AI SDK driver for `config`. */
  driver?: ModelDriver;
  recorder?: Recorder;
  logger?: Logger;
  /** Called once per model call; the server writes these to `llm_calls`. */
  onUsage?: (record: UsageRecord) => void | Promise<void>;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  /** Retries per model on retryable errors before moving to the fallback. Default 2. */
  retries?: number;
  /** Base backoff in ms (doubles per retry). Default 500. */
  backoffMs?: number;
}

export interface ExtractRequest<S extends z.ZodType> {
  tier: Tier;
  schema: S;
  system: string;
  parts: Part[];
  meta: CallMeta;
}

export interface GenerateRequest {
  tier: Tier;
  system: string;
  parts: Part[];
  meta: CallMeta;
}

export interface CallUsage {
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
}

export type ExtractResult<T> =
  | { ok: true; object: T; model: ModelRef; usage: CallUsage; callId: string; requestId: string }
  | {
      ok: false;
      error: { code: "schema_repair_failed"; issues: string[] };
      model: ModelRef;
      usage: CallUsage;
      callId: string;
      requestId: string;
    };

export interface GenerateResult {
  text: string;
  model: ModelRef;
  usage: CallUsage;
  callId: string;
  requestId: string;
}

export interface Llm {
  readonly config: LlmConfig;
  extract<S extends z.ZodType>(request: ExtractRequest<S>): Promise<ExtractResult<z.output<S>>>;
  generate(request: GenerateRequest): Promise<GenerateResult>;
  /** The stricter of the tier's primary and fallback provider limits. */
  limits(tier: Tier): ProviderLimits;
}

function issuesOf(error: z.ZodError): string[] {
  return error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
}

function parseLoose(result: DriverResult): unknown {
  if (result.object !== undefined) return result.object;
  const text = (result.text ?? "").trim();
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  try {
    return JSON.parse(fenced?.[1] ?? text);
  } catch {
    return undefined;
  }
}

function repairPart(issues: string[], previous: DriverResult): Part {
  const shown =
    previous.object !== undefined
      ? JSON.stringify(previous.object)
      : (previous.text ?? "").slice(0, 20_000);
  return {
    type: "text",
    text: [
      "Your previous answer did not match the required JSON schema.",
      "Validation errors:",
      ...issues.map((i) => `- ${i}`),
      "Previous answer:",
      shown,
      "Return the corrected JSON only. Use null with a short note where a value is absent or unclear.",
    ].join("\n"),
  };
}

/**
 * Creates the model client. Packs and the pipeline see only tiers; this layer picks models,
 * retries, falls back to the other provider, repairs schema failures once and records usage.
 */
export function createLlm(config: LlmConfig, options: LlmOptions = {}): Llm {
  const logger = options.logger ?? silentLogger;
  const now = options.now ?? (() => new Date());
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const retries = options.retries ?? 2;
  const backoffMs = options.backoffMs ?? 500;

  let liveDriver = options.driver;
  const getLive = () => {
    liveDriver ??= createAiSdkDriver(config);
    return liveDriver;
  };
  const recorded = options.recorder?.wrap(
    options.recorder.mode === "replay" ? undefined : getLive(),
  );
  const driver: ModelDriver = recorded ?? { call: (req) => getLive().call(req) };

  async function emit(record: UsageRecord) {
    logger.info("llm.call", {
      callId: record.callId,
      requestId: record.requestId,
      model: record.model,
      step: record.step,
      runId: record.runId,
      orgId: record.orgId,
      ok: record.ok,
      errorKind: record.errorKind,
      latencyMs: record.latencyMs,
      fromCache: record.fromCache,
    });
    await options.onUsage?.(record);
  }

  /** One call with retries on retryable errors. Emits a usage record per attempt. */
  async function callModel(
    model: ModelRef,
    tier: Tier,
    base: Omit<DriverRequest, "provider" | "modelId">,
    requestId: string,
  ): Promise<{ result: DriverResult; callId: string; usage: CallUsage }> {
    const { provider, modelId } = parseModelRef(model);
    for (let attempt = 0; ; attempt++) {
      const callId = crypto.randomUUID();
      const started = now();
      const t0 = Date.now();
      const record = (ok: boolean, r?: DriverResult, errorKind?: UsageRecord["errorKind"]) => {
        const inputTokens = r?.inputTokens ?? 0;
        const outputTokens = r?.outputTokens ?? 0;
        return {
          callId,
          requestId,
          tier,
          provider,
          model,
          transport: config.transport,
          step: base.meta.step,
          orgId: base.meta.orgId,
          runId: base.meta.runId,
          inputTokens,
          outputTokens,
          costMicroUsd: costMicroUsd(
            model,
            inputTokens,
            outputTokens,
            started.toISOString().slice(0, 10),
          ),
          latencyMs: Date.now() - t0,
          ok,
          errorKind,
          gatewayLogId: r?.gatewayLogId,
          fromCache: recorded?.lastFromCache() ?? false,
          startedAt: started.toISOString(),
        } satisfies UsageRecord;
      };
      try {
        const request: DriverRequest = { ...base, provider, modelId };
        if (config.cache.enabled) request.cacheKey = await recordingKey(request);
        const result = await driver.call(request);
        const rec = record(true, result);
        await emit(rec);
        return {
          result,
          callId,
          usage: {
            inputTokens: rec.inputTokens,
            outputTokens: rec.outputTokens,
            costMicroUsd: rec.costMicroUsd ?? 0,
          },
        };
      } catch (error) {
        // Only classified provider failures are retried or trigger fallback. Anything else
        // (a recording miss, a bug, a scripted test error) surfaces immediately.
        if (!(error instanceof LlmCallError)) throw error;
        const failure = error;
        await emit(record(false, undefined, failure.kind));
        if (!failure.retryable || attempt >= retries) throw failure;
        await sleep(backoffMs * 2 ** attempt);
      }
    }
  }

  function candidates(tier: Tier): ModelRef[] {
    const { primary, fallback } = config.tiers[tier];
    return primary === fallback ? [primary] : [primary, fallback];
  }

  function baseRequest(
    tier: Tier,
    system: string,
    parts: Part[],
    meta: CallMeta,
    schema?: z.ZodType,
  ) {
    return {
      system,
      parts,
      jsonSchema: schema
        ? (z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Record<
            string,
            unknown
          >)
        : undefined,
      maxOutputTokens: TIER_MAX_OUTPUT_TOKENS[tier],
      timeoutMs: TIER_TIMEOUT_MS[tier],
      meta,
    };
  }

  async function withFallback<T>(tier: Tier, run: (model: ModelRef) => Promise<T>): Promise<T> {
    const attempts: { model: ModelRef; kind: LlmErrorKind; message: string }[] = [];
    let misses = 0;
    const models = candidates(tier);
    for (const model of models) {
      if (recorded === undefined || options.recorder?.mode !== "replay") {
        const missing = missingCredentials(config, parseModelRef(model).provider);
        if (missing.length > 0) {
          attempts.push({ model, kind: "auth", message: `missing ${missing.join(", ")}` });
          continue;
        }
      }
      try {
        return await run(model);
      } catch (error) {
        if (error instanceof RecordingMissError) {
          misses++;
          if (misses === models.length) throw error;
          continue;
        }
        if (error instanceof LlmCallError) {
          attempts.push({ model, kind: error.kind, message: error.message });
          logger.warn("llm.fallback", { model, kind: error.kind, tier });
          continue;
        }
        throw error;
      }
    }
    throw new LlmUnavailableError(`All models for tier "${tier}" failed`, attempts);
  }

  return {
    config,

    limits(tier) {
      const [a, b] = candidates(tier).map((m) => PROVIDER_LIMITS[parseModelRef(m).provider]);
      if (!a) throw new Error(`No models for tier ${tier}`);
      if (!b) return a;
      return {
        maxPdfPages: Math.min(a.maxPdfPages, b.maxPdfPages),
        maxFileBytes: Math.min(a.maxFileBytes, b.maxFileBytes),
        maxRequestBytes: Math.min(a.maxRequestBytes, b.maxRequestBytes),
      };
    },

    async extract(request) {
      const requestId = crypto.randomUUID();
      const base = baseRequest(
        request.tier,
        request.system,
        request.parts,
        request.meta,
        request.schema,
      );
      return withFallback(request.tier, async (model) => {
        const first = await callModel(model, request.tier, base, requestId);
        const firstParse = request.schema.safeParse(parseLoose(first.result));
        if (firstParse.success) {
          return {
            ok: true as const,
            object: firstParse.data,
            model,
            usage: first.usage,
            callId: first.callId,
            requestId,
          };
        }
        // Schema repair: one retry with the validation errors attached. Never coerce silently.
        const issues = issuesOf(firstParse.error);
        logger.warn("llm.schema_repair", {
          model,
          step: request.meta.step,
          runId: request.meta.runId,
          issues: issues.length,
        });
        const repaired = await callModel(
          model,
          request.tier,
          { ...base, parts: [...base.parts, repairPart(issues, first.result)] },
          requestId,
        );
        const usage = {
          inputTokens: first.usage.inputTokens + repaired.usage.inputTokens,
          outputTokens: first.usage.outputTokens + repaired.usage.outputTokens,
          costMicroUsd: first.usage.costMicroUsd + repaired.usage.costMicroUsd,
        };
        const secondParse = request.schema.safeParse(parseLoose(repaired.result));
        if (secondParse.success) {
          return {
            ok: true as const,
            object: secondParse.data,
            model,
            usage,
            callId: repaired.callId,
            requestId,
          };
        }
        return {
          ok: false as const,
          error: { code: "schema_repair_failed" as const, issues: issuesOf(secondParse.error) },
          model,
          usage,
          callId: repaired.callId,
          requestId,
        };
      });
    },

    async generate(request) {
      const requestId = crypto.randomUUID();
      const base = baseRequest(request.tier, request.system, request.parts, request.meta);
      return withFallback(request.tier, async (model) => {
        const { result, callId, usage } = await callModel(model, request.tier, base, requestId);
        return { text: result.text ?? "", model, usage, callId, requestId };
      });
    },
  };
}
