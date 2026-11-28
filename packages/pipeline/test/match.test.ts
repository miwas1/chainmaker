import { createLlm, llmConfigFromEnv } from "@kit/llm";
import { createScriptedDriver, matchStep, objectAnswer } from "@kit/testing";
import { describe, expect, it } from "vitest";
import { createMatcher, matchPrompt } from "../src/match";

const candidates = [
  {
    id: "CND-20",
    text: "CND-20 PVC conduit 20mm",
    source: { kind: "reference" as const, setId: "s", rowId: "r1" },
  },
  {
    id: "CND-25",
    text: "CND-25 PVC conduit 25mm",
    source: { kind: "reference" as const, setId: "s", rowId: "r2" },
  },
];

function matcherAnswering(answer: unknown) {
  const driver = createScriptedDriver([
    { match: matchStep("match:"), respond: () => objectAnswer(answer) },
  ]);
  const llm = createLlm(llmConfigFromEnv({ ANTHROPIC_API_KEY: "test", GEMINI_API_KEY: "test" }), {
    driver,
  });
  return { match: createMatcher(llm, { runId: "r" }), driver };
}

describe("ctx.match", () => {
  it("returns a confident pick with the candidate's source", async () => {
    const { match } = matcherAnswering({
      choice: "CND-20",
      confidence: "high",
      reason: "size agrees",
    });
    expect(await match({ purpose: "sku", query: "Conduit 20mm", candidates })).toMatchObject({
      status: "matched",
      id: "CND-20",
      source: { rowId: "r1" },
    });
  });

  it("keeps a low-confidence pick low and turns an id it was not offered into an abstention", async () => {
    expect(
      await matcherAnswering({ choice: "CND-25", confidence: "low", reason: "?" }).match({
        purpose: "sku",
        query: "Conduit",
        candidates,
      }),
    ).toMatchObject({ status: "low_confidence", id: "CND-25" });
    expect(
      await matcherAnswering({ choice: "CND-99", confidence: "high", reason: "x" }).match({
        purpose: "sku",
        query: "Conduit",
        candidates,
      }),
    ).toMatchObject({ status: "abstained", id: null });
    expect(
      await matcherAnswering({ choice: null, confidence: "low", reason: "none fit" }).match({
        purpose: "sku",
        query: "Conduit",
        candidates,
      }),
    ).toMatchObject({ status: "abstained", id: null });
  });

  it("makes no model call without candidates", async () => {
    const { match, driver } = matcherAnswering({
      choice: "CND-20",
      confidence: "high",
      reason: "",
    });
    expect(await match({ purpose: "sku", query: "Fire alarm", candidates: [] })).toMatchObject({
      status: "no_candidates",
    });
    expect(driver.calls).toHaveLength(0);
  });

  it("puts the query on the first line and lists only the offered candidates", () => {
    const prompt = matchPrompt({ purpose: "sku", query: "  Conduit\n20mm ", candidates });
    expect(prompt.split("\n")[0]).toBe("Item: Conduit 20mm");
    expect(prompt).toContain("id: CND-25");
  });
});
