import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  applyTierOverrides,
  costMicroUsd,
  createAiSdkDriver,
  createLlm,
  createRecorder,
  DEFAULT_TIERS,
  type DriverRequest,
  type DriverResult,
  LlmCallError,
  type LlmConfig,
  LlmUnavailableError,
  llmConfigFromEnv,
  type ModelDriver,
  memoryCacheStore,
  RecordingMissError,
  type UsageRecord,
} from "../src/index";
import { anthropicText, capturingFetch, configFor, geminiText } from "./helpers";

const Schema = z.object({ total: z.string().nullable(), note: z.string().optional() });
const parts = [{ type: "text" as const, text: "doc" }];
const meta = { step: "extract:test", orgId: "o1", runId: "r1" };

/** Driver that answers from a queue; each entry is a result or an error to throw. */
function queueDriver(queue: (DriverResult | Error)[]) {
  const seen: DriverRequest[] = [];
  const driver: ModelDriver = {
    async call(request) {
      seen.push(request);
      const next = queue.shift();
      if (!next) throw new Error("queue empty");
      if (next instanceof Error) throw next;
      return next;
    },
  };
  return { driver, seen };
}

const ok = (object: unknown): DriverResult => ({
  object,
  inputTokens: 1_000_000,
  outputTokens: 100_000,
});
const noSleep = async () => {};

function baseConfig(): LlmConfig {
  return configFor("direct");
}

describe("tiers", () => {
  it("resolves defaults and applies overrides by string or object", () => {
    const tiers = applyTierOverrides(DEFAULT_TIERS, {
      balanced: "google:override-model",
      deep: { fallback: "anthropic:other" },
    });
    expect(tiers.balanced.primary).toBe("google:override-model");
    expect(tiers.balanced.fallback).toBe(DEFAULT_TIERS.balanced.fallback);
    expect(tiers.deep.fallback).toBe("anthropic:other");
    expect(tiers.fast).toEqual(DEFAULT_TIERS.fast);
  });

  it("reads LLM_TIER_OVERRIDES and rejects bad values", () => {
    const config = llmConfigFromEnv({ LLM_TIER_OVERRIDES: '{"fast":"anthropic:x"}' });
    expect(config.tiers.fast.primary).toBe("anthropic:x");
    expect(() => llmConfigFromEnv({ LLM_TIER_OVERRIDES: '{"fast":"openai:x"}' })).toThrow();
    expect(() => llmConfigFromEnv({ LLM_TRANSPORT: "carrier-pigeon" })).toThrow(/LLM_TRANSPORT/);
  });

  it("reports the stricter provider limits for a mixed tier", () => {
    const llm = createLlm(baseConfig(), { driver: queueDriver([]).driver });
    expect(llm.limits("balanced").maxPdfPages).toBe(100);
  });
});

describe("cost", () => {
  it("computes integer micro-USD from the price table, by date", () => {
    // 1M input at $2 + 100k output at $10 = $2 + $1 = $3 = 3,000,000 micro-USD
    expect(costMicroUsd("anthropic:claude-sonnet-5-5", 1_000_000, 100_000, "2026-11-28")).toBe(
      3_000_000,
    );
    expect(costMicroUsd("google:gemini-4-argon", 1_000_000, 0, "2026-11-30")).toBe(2_000_000);
    expect(costMicroUsd("google:gemini-4-argon", 1_000_000, 0, "2026-12-01")).toBe(4_000_000);
  });

  it("uses long-prompt prices above the threshold", () => {
    expect(costMicroUsd("anthropic:claude-haiku-5-5", 100_000, 0, "2026-11-28")).toBe(10_000);
    expect(costMicroUsd("anthropic:claude-haiku-5-5", 100_001, 0, "2026-11-28")).toBe(50_001);
  });

  it("returns null for a model without a price", () => {
    expect(costMicroUsd("anthropic:unknown", 1, 1, "2026-11-28")).toBeNull();
  });
});

describe("extract", () => {
  it("returns a validated object with usage and a cost", async () => {
    const usage: UsageRecord[] = [];
    const { driver } = queueDriver([ok({ total: "12.00" })]);
    const llm = createLlm(baseConfig(), { driver, onUsage: (r) => void usage.push(r) });
    const result = await llm.extract({
      tier: "balanced",
      schema: Schema,
      system: "s",
      parts,
      meta,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.object).toEqual({ total: "12.00" });
    expect(result.model).toBe(DEFAULT_TIERS.balanced.primary);
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({
      ok: true,
      step: "extract:test",
      runId: "r1",
      transport: "direct",
    });
    expect(usage[0]?.costMicroUsd).toBe(3_000_000);
  });

  it("repairs once with the validation errors attached", async () => {
    const { driver, seen } = queueDriver([ok({ total: 12 }), ok({ total: "12.00" })]);
    const llm = createLlm(baseConfig(), { driver });
    const result = await llm.extract({
      tier: "balanced",
      schema: Schema,
      system: "s",
      parts,
      meta,
    });
    expect(result.ok).toBe(true);
    expect(seen).toHaveLength(2);
    const repairText = seen[1]?.parts.at(-1);
    expect(repairText?.type === "text" && repairText.text).toMatch(/did not match[\s\S]*total/);
  });

  it("returns a typed schema_repair_failed failure after a second invalid answer", async () => {
    const { driver } = queueDriver([
      ok({ total: 12 }),
      { text: "not json", inputTokens: 1, outputTokens: 1 },
    ]);
    const llm = createLlm(baseConfig(), { driver });
    const result = await llm.extract({
      tier: "balanced",
      schema: Schema,
      system: "s",
      parts,
      meta,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("schema_repair_failed");
      expect(result.error.issues.length).toBeGreaterThan(0);
    }
  });

  it("parses JSON text, including fenced JSON", async () => {
    const { driver } = queueDriver([
      { text: '```json\n{"total":"1.00"}\n```', inputTokens: 1, outputTokens: 1 },
    ]);
    const llm = createLlm(baseConfig(), { driver });
    const result = await llm.extract({ tier: "fast", schema: Schema, system: "s", parts, meta });
    expect(result.ok && result.object.total).toBe("1.00");
  });
});

describe("fallback", () => {
  it("retries with backoff, then falls back to the other provider", async () => {
    const sleeps: number[] = [];
    const usage: UsageRecord[] = [];
    const rate = () => new LlmCallError("rate limited", "rate_limit", true, 429);
    const { driver, seen } = queueDriver([rate(), rate(), rate(), ok({ total: "9.00" })]);
    const llm = createLlm(baseConfig(), {
      driver,
      sleep: async (ms) => void sleeps.push(ms),
      onUsage: (r) => void usage.push(r),
    });
    const result = await llm.extract({
      tier: "balanced",
      schema: Schema,
      system: "s",
      parts,
      meta,
    });
    expect(result.ok).toBe(true);
    expect(result.model).toBe(DEFAULT_TIERS.balanced.fallback);
    expect(sleeps).toEqual([500, 1000]);
    expect(seen.map((r) => r.provider)).toEqual(["anthropic", "anthropic", "anthropic", "google"]);
    expect(usage.map((u) => u.ok)).toEqual([false, false, false, true]);
    expect(new Set(usage.map((u) => u.requestId)).size).toBe(1);
  });

  it("falls back immediately on a non-retryable error", async () => {
    const { driver, seen } = queueDriver([
      new LlmCallError("unauthorised", "auth", false, 401),
      ok({ total: null }),
    ]);
    const llm = createLlm(baseConfig(), { driver, sleep: noSleep });
    const result = await llm.extract({ tier: "deep", schema: Schema, system: "s", parts, meta });
    expect(result.model).toBe(DEFAULT_TIERS.deep.fallback);
    expect(seen).toHaveLength(2);
  });

  it("throws LlmUnavailableError when every model fails", async () => {
    const down = () => new LlmCallError("provider error", "provider", true, 503);
    const { driver } = queueDriver([down(), down(), down(), down(), down(), down()]);
    const llm = createLlm(baseConfig(), { driver, sleep: noSleep });
    await expect(llm.generate({ tier: "fast", system: "s", parts, meta })).rejects.toBeInstanceOf(
      LlmUnavailableError,
    );
  });

  it("skips a provider whose credentials are missing", async () => {
    const config = llmConfigFromEnv({ GEMINI_API_KEY: "g" });
    const { driver, seen } = queueDriver([ok({ total: "1" })]);
    const llm = createLlm(config, { driver });
    const result = await llm.extract({
      tier: "balanced",
      schema: Schema,
      system: "s",
      parts,
      meta,
    });
    expect(result.model).toBe(DEFAULT_TIERS.balanced.fallback);
    expect(seen.map((r) => r.provider)).toEqual(["google"]);
  });
});

describe("recorder", () => {
  it("records in record mode and serves the same answer in replay mode with no keys", async () => {
    const store = memoryCacheStore();
    const { driver } = queueDriver([ok({ total: "5.00" })]);
    const recordLlm = createLlm(baseConfig(), {
      driver,
      recorder: createRecorder("record", store),
    });
    await recordLlm.extract({ tier: "balanced", schema: Schema, system: "s", parts, meta });
    expect(Object.keys(store.entries())).toHaveLength(1);

    const usage: UsageRecord[] = [];
    const replayLlm = createLlm(llmConfigFromEnv({}), {
      recorder: createRecorder("replay", store),
      onUsage: (r) => void usage.push(r),
    });
    const result = await replayLlm.extract({
      tier: "balanced",
      schema: Schema,
      system: "s",
      parts,
      meta,
    });
    expect(result.ok && result.object).toEqual({ total: "5.00" });
    expect(usage[0]?.fromCache).toBe(true);
  });

  it("fails on a miss in replay mode", async () => {
    const llm = createLlm(llmConfigFromEnv({}), {
      recorder: createRecorder("replay", memoryCacheStore()),
    });
    await expect(
      llm.extract({ tier: "balanced", schema: Schema, system: "s", parts, meta }),
    ).rejects.toBeInstanceOf(RecordingMissError);
  });

  it("keys on file content, so a changed document misses", async () => {
    const store = memoryCacheStore();
    const filePart = (byte: number) => [
      { type: "file" as const, mediaType: "application/pdf", data: new Uint8Array([byte]) },
    ];
    const { driver } = queueDriver([ok({ total: "1" })]);
    await createLlm(baseConfig(), { driver, recorder: createRecorder("record", store) }).extract({
      tier: "fast",
      schema: Schema,
      system: "s",
      parts: filePart(1),
      meta,
    });
    const replay = createLlm(baseConfig(), { recorder: createRecorder("replay", store) });
    await expect(
      replay.extract({ tier: "fast", schema: Schema, system: "s", parts: filePart(2), meta }),
    ).rejects.toBeInstanceOf(RecordingMissError);
  });

  it("live mode calls the model and saves nothing", async () => {
    const store = memoryCacheStore();
    const { driver } = queueDriver([ok({ total: "1" })]);
    const llm = createLlm(baseConfig(), { driver, recorder: createRecorder("live", store) });
    await llm.extract({ tier: "fast", schema: Schema, system: "s", parts, meta });
    expect(Object.keys(store.entries())).toHaveLength(0);
  });
});

describe("structured output through the AI SDK", () => {
  it("anthropic: returns a parsed object", async () => {
    const { fetchImpl, calls } = capturingFetch(() => anthropicText('{"total":"7.50"}'));
    const config = configFor("direct");
    const llm = createLlm(config, { driver: createAiSdkDriver(config, { fetch: fetchImpl }) });
    const result = await llm.extract({
      tier: "balanced",
      schema: Schema,
      system: "s",
      parts,
      meta,
    });
    expect(result.ok && result.object).toEqual({ total: "7.50" });
    expect(calls).toHaveLength(1);
  });

  it("google: returns a parsed object", async () => {
    const { fetchImpl } = capturingFetch(() => geminiText('{"total":"7.50"}'));
    const config = configFor("direct");
    const llm = createLlm(config, { driver: createAiSdkDriver(config, { fetch: fetchImpl }) });
    const result = await llm.extract({ tier: "fast", schema: Schema, system: "s", parts, meta });
    expect(result.ok && result.object).toEqual({ total: "7.50" });
  });

  it("schema-invalid model output goes to repair, not to fallback", async () => {
    let n = 0;
    const { fetchImpl, calls } = capturingFetch(() =>
      anthropicText(n++ === 0 ? '{"total":12}' : '{"total":"12.00"}'),
    );
    const config = configFor("direct");
    const llm = createLlm(config, { driver: createAiSdkDriver(config, { fetch: fetchImpl }) });
    const result = await llm.extract({
      tier: "balanced",
      schema: Schema,
      system: "s",
      parts,
      meta,
    });
    expect(result.ok && result.object).toEqual({ total: "12.00" });
    expect(calls.map((c) => c.url)).toEqual([
      "https://api.anthropic.com/v1/messages",
      "https://api.anthropic.com/v1/messages",
    ]);
  });
});
