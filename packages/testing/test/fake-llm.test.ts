import { createLlm, llmConfigFromEnv } from "@kit/llm";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createScriptedDriver, fileHashes, matchStep, objectAnswer } from "../src/index";

describe("createScriptedDriver", () => {
  it("answers by rule, records calls and fails loudly on unmatched requests", async () => {
    const driver = createScriptedDriver([
      { match: matchStep("extract:"), respond: () => objectAnswer({ n: 1 }), times: 1 },
    ]);
    const llm = createLlm(llmConfigFromEnv({ ANTHROPIC_API_KEY: "x", GEMINI_API_KEY: "y" }), {
      driver,
      sleep: async () => {},
    });
    const schema = z.object({ n: z.number() });
    const first = await llm.extract({
      tier: "balanced",
      schema,
      system: "s",
      parts: [{ type: "file", mediaType: "application/pdf", data: new Uint8Array([1, 2, 3]) }],
      meta: { step: "extract:x" },
    });
    expect(first.ok && first.object).toEqual({ n: 1 });
    expect(driver.calls).toHaveLength(1);
    const call = driver.calls[0];
    expect(call && (await fileHashes(call))[0]).toMatch(/^[0-9a-f]{64}$/);
    await expect(
      llm.extract({
        tier: "balanced",
        schema,
        system: "s",
        parts: [],
        meta: { step: "extract:x" },
      }),
    ).rejects.toThrow(/no rule/);
  });
});
