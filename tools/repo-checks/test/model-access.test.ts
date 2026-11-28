import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { importSpecifiers } from "../src/imports";
import { repoRoot, sourceFiles, workspaceRoots } from "../src/repo";

// Rule (CLAUDE.md): only packages/llm may import a model SDK or contain a model ID.
const LLM_DIR = path.join(repoRoot, "packages", "llm");
const SELF_DIR = path.join(repoRoot, "tools", "repo-checks");
const MODEL_SDKS =
  /^(ai|@ai-sdk\/.+|@anthropic-ai\/.+|@google\/genai|@google\/generative-ai|openai)$/;
const MODEL_ID = /\b(claude-(?:opus|sonnet|haiku|fable|mythos)-\d[\w.-]*|gemini-\d[\w.-]*)\b/;
const CODE_AND_CONFIG = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|json|jsonc|html)$/;

function filesOutsideLlm(extensions?: RegExp): string[] {
  return workspaceRoots()
    .flatMap((root) => sourceFiles(root, extensions))
    .filter((f) => !f.startsWith(LLM_DIR + path.sep) && !f.startsWith(SELF_DIR + path.sep));
}

describe("model access is confined to packages/llm", () => {
  it("detects model SDK specifiers and model IDs", () => {
    expect(MODEL_SDKS.test("@ai-sdk/anthropic")).toBe(true);
    expect(MODEL_SDKS.test("ai")).toBe(true);
    expect(MODEL_SDKS.test("aid")).toBe(false);
    expect(MODEL_ID.test('"claude-sonnet-5-5"')).toBe(true);
    expect(MODEL_ID.test("gemini-3.8-flash")).toBe(true);
    expect(MODEL_ID.test("claude-code")).toBe(false);
  });

  it("no model SDK import outside packages/llm", () => {
    const problems = filesOutsideLlm().flatMap((file) =>
      importSpecifiers(readFileSync(file, "utf8"))
        .filter((spec) =>
          MODEL_SDKS.test(
            spec
              .split("/")
              .slice(0, spec.startsWith("@") ? 2 : 1)
              .join("/"),
          ),
        )
        .map((spec) => `${path.relative(repoRoot, file)} imports ${spec}`),
    );
    expect(problems).toEqual([]);
  });

  it("no model SDK dependency outside packages/llm", () => {
    const problems = filesOutsideLlm(/^package\.json$/).flatMap((file) => {
      const pkg = JSON.parse(readFileSync(file, "utf8")) as Record<string, Record<string, string>>;
      const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
      return Object.keys(deps)
        .filter((name) => MODEL_SDKS.test(name))
        .map((name) => `${path.relative(repoRoot, file)} depends on ${name}`);
    });
    expect(problems).toEqual([]);
  });

  it("no model ID outside packages/llm", () => {
    const problems = filesOutsideLlm(CODE_AND_CONFIG).flatMap((file) => {
      const match = readFileSync(file, "utf8").match(MODEL_ID);
      return match ? [`${path.relative(repoRoot, file)} contains model ID ${match[0]}`] : [];
    });
    expect(problems).toEqual([]);
  });
});
