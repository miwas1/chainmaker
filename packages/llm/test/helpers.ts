import { type LlmConfig, llmConfigFromEnv } from "../src/index";

export const KEYS = {
  ANTHROPIC_API_KEY: "sk-ant-test",
  GEMINI_API_KEY: "gem-test",
  CF_ACCOUNT_ID: "acct123",
  AI_GATEWAY_ID: "gw-test",
  CF_AIG_TOKEN: "aig-token",
};

export function configFor(
  transport: "direct" | "gateway",
  keys: "request" | "stored" = "request",
): LlmConfig {
  return llmConfigFromEnv({ ...KEYS, LLM_TRANSPORT: transport, LLM_GATEWAY_KEYS: keys });
}

export interface Captured {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

/** A fetch that records each request and answers like the provider would. */
export function capturingFetch(reply: (url: string, body: Record<string, unknown>) => unknown) {
  const calls: Captured[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ url, headers, body });
    return new Response(JSON.stringify(reply(url, body)), {
      status: 200,
      headers: { "content-type": "application/json", "cf-aig-log-id": "log-abc" },
    });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

export function anthropicText(text: string) {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "test",
    content: [{ type: "text", text }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 1000, output_tokens: 200 },
  };
}

export function geminiText(text: string) {
  return {
    candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP", index: 0 }],
    usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200, totalTokenCount: 1200 },
  };
}
