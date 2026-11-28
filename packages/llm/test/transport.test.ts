import { describe, expect, it } from "vitest";
import { createAiSdkDriver, createLlm, providerEndpoint } from "../src/index";
import { anthropicText, capturingFetch, configFor, geminiText } from "./helpers";

const GW = "https://gateway.ai.cloudflare.com/v1/acct123/gw-test";

describe("providerEndpoint", () => {
  it("direct: provider base URL with the provider key", () => {
    expect(providerEndpoint(configFor("direct"), "anthropic")).toMatchObject({
      baseURL: "https://api.anthropic.com/v1",
      apiKey: "sk-ant-test",
      headers: {},
    });
    expect(providerEndpoint(configFor("direct"), "google")).toMatchObject({
      baseURL: "https://generativelanguage.googleapis.com/v1beta",
      apiKey: "gem-test",
    });
  });

  it("gateway + request keys: gateway URL, provider key and gateway token", () => {
    const ep = providerEndpoint(configFor("gateway", "request"), "anthropic");
    expect(ep.baseURL).toBe(`${GW}/anthropic/v1`);
    expect(ep.apiKey).toBe("sk-ant-test");
    expect(ep.headers).toEqual({ "cf-aig-authorization": "Bearer aig-token" });
    expect(providerEndpoint(configFor("gateway", "request"), "google").baseURL).toBe(
      `${GW}/google-ai-studio/v1beta`,
    );
  });

  it("gateway + stored keys: no real provider key, key header stripped", () => {
    const ep = providerEndpoint(configFor("gateway", "stored"), "anthropic");
    expect(ep.apiKey).not.toBe("sk-ant-test");
    expect(ep.stripHeaders).toContain("x-api-key");
    expect(providerEndpoint(configFor("gateway", "stored"), "google").stripHeaders).toContain(
      "x-goog-api-key",
    );
  });
});

type Combo = { transport: "direct" | "gateway"; keys: "request" | "stored" };
const combos: Combo[] = [
  { transport: "direct", keys: "request" },
  { transport: "gateway", keys: "request" },
  { transport: "gateway", keys: "stored" },
];

describe("final request URL and headers through the AI SDK (2 providers x 3 modes)", () => {
  for (const { transport, keys } of combos) {
    const label = transport === "direct" ? "direct" : `gateway+${keys}`;

    it(`anthropic ${label}`, async () => {
      const { fetchImpl, calls } = capturingFetch(() => anthropicText("hello"));
      const config = configFor(transport, keys);
      const llm = createLlm(
        {
          ...config,
          tiers: { ...config.tiers, fast: { primary: "anthropic:m-a", fallback: "anthropic:m-a" } },
        },
        { driver: createAiSdkDriver(config, { fetch: fetchImpl }) },
      );
      const out = await llm.generate({
        tier: "fast",
        system: "s",
        parts: [{ type: "text", text: "hi" }],
        meta: { step: "smoke", orgId: "org1", runId: "run1" },
      });
      expect(out.text).toBe("hello");
      const [call] = calls;
      expect(call).toBeDefined();
      if (!call) return;
      const base = transport === "direct" ? "https://api.anthropic.com/v1" : `${GW}/anthropic/v1`;
      expect(call.url).toBe(`${base}/messages`);
      expect(call.body.model).toBe("m-a");
      if (keys === "stored" && transport === "gateway") {
        expect(call.headers["x-api-key"]).toBeUndefined();
        expect(call.headers.authorization).toBeUndefined();
      } else {
        expect(call.headers["x-api-key"]).toBe("sk-ant-test");
      }
      if (transport === "gateway") {
        expect(call.headers["cf-aig-authorization"]).toBe("Bearer aig-token");
        expect(JSON.parse(call.headers["cf-aig-metadata"] ?? "{}")).toEqual({
          step: "smoke",
          orgId: "org1",
          runId: "run1",
        });
        expect(call.headers["cf-aig-skip-cache"]).toBe("true");
        expect(call.headers["cf-aig-collect-log-payload"]).toBe("false");
      } else {
        expect(call.headers["cf-aig-authorization"]).toBeUndefined();
        expect(call.headers["cf-aig-metadata"]).toBeUndefined();
      }
    });

    it(`google ${label}`, async () => {
      const { fetchImpl, calls } = capturingFetch(() => geminiText("hola"));
      const config = configFor(transport, keys);
      const llm = createLlm(
        {
          ...config,
          tiers: { ...config.tiers, fast: { primary: "google:m-g", fallback: "google:m-g" } },
        },
        { driver: createAiSdkDriver(config, { fetch: fetchImpl }) },
      );
      const out = await llm.generate({
        tier: "fast",
        system: "s",
        parts: [{ type: "text", text: "hi" }],
        meta: { step: "smoke" },
      });
      expect(out.text).toBe("hola");
      const [call] = calls;
      expect(call).toBeDefined();
      if (!call) return;
      const base =
        transport === "direct"
          ? "https://generativelanguage.googleapis.com/v1beta"
          : `${GW}/google-ai-studio/v1beta`;
      expect(call.url).toBe(`${base}/models/m-g:generateContent`);
      if (keys === "stored" && transport === "gateway") {
        expect(call.headers["x-goog-api-key"]).toBeUndefined();
      } else {
        expect(call.headers["x-goog-api-key"]).toBe("gem-test");
      }
      expect(call.headers["cf-aig-authorization"]).toBe(
        transport === "gateway" ? "Bearer aig-token" : undefined,
      );
    });
  }

  it("turns gateway caching on with a cache key and TTL when enabled", async () => {
    const { fetchImpl, calls } = capturingFetch(() => anthropicText("x"));
    const base = configFor("gateway", "request");
    const config = { ...base, cache: { enabled: true, ttlSeconds: 600 } };
    const driver = createAiSdkDriver(config, { fetch: fetchImpl });
    await driver.call({
      provider: "anthropic",
      modelId: "m",
      system: "s",
      parts: [{ type: "text", text: "hi" }],
      maxOutputTokens: 10,
      timeoutMs: 1000,
      meta: { step: "replay" },
      cacheKey: "k1",
    });
    expect(calls[0]?.headers["cf-aig-cache-key"]).toBe("k1");
    expect(calls[0]?.headers["cf-aig-cache-ttl"]).toBe("600");
    expect(calls[0]?.headers["cf-aig-skip-cache"]).toBeUndefined();
  });

  it("sends a PDF as a document part and records the gateway log id", async () => {
    const { fetchImpl, calls } = capturingFetch(() => anthropicText('{"total":"12.00"}'));
    const config = configFor("gateway", "request");
    const driver = createAiSdkDriver(config, { fetch: fetchImpl });
    const result = await driver.call({
      provider: "anthropic",
      modelId: "m",
      system: "s",
      parts: [
        { type: "file", mediaType: "application/pdf", data: new Uint8Array([37, 80, 68, 70]) },
      ],
      maxOutputTokens: 10,
      timeoutMs: 1000,
      meta: { step: "extract" },
    });
    expect(result.gatewayLogId).toBe("log-abc");
    const messages = calls[0]?.body.messages as { content: { type: string }[] }[];
    expect(messages[0]?.content.some((c) => c.type === "document")).toBe(true);
  });
});

describe("listProviderModels", () => {
  it("pages through the Anthropic and Gemini model lists", async () => {
    const { listProviderModels } = await import("../src/index");
    const anth = capturingFetch((url) =>
      url.includes("after_id")
        ? { data: [{ id: "m2" }], has_more: false }
        : { data: [{ id: "m1" }], has_more: true, last_id: "m1" },
    );
    expect(await listProviderModels(configFor("direct"), "anthropic", anth.fetchImpl)).toEqual([
      "m1",
      "m2",
    ]);
    expect(anth.calls[0]?.headers["x-api-key"]).toBe("sk-ant-test");
    const gem = capturingFetch(() => ({ models: [{ name: "models/g1" }] }));
    expect(await listProviderModels(configFor("direct"), "google", gem.fetchImpl)).toEqual(["g1"]);
  });
});
