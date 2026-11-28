import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { importSpecifiers } from "../src/imports";
import { repoRoot, sourceFiles, workspaceRoots } from "../src/repo";

// Rule (CLAUDE.md, section 13.6): only services/billing-hub may hold payment keys or call
// Paystack or Stripe. This fails the build if a key name, a key, a provider SDK import or a
// provider API host appears anywhere else.
const HUB_DIR = path.join(repoRoot, "services", "billing-hub");
const SELF = path.join(repoRoot, "tools", "repo-checks", "test", "payment-isolation.test.ts");
const PAYMENT_SDKS = /^(stripe|paystack(?:-[\w-]+)?|@paystack\/.+|@stripe\/.+)$/;
const KEY_NAME = /\b(?:PAYSTACK|STRIPE)_[A-Z0-9_]*(?:KEY|SECRET)\b/;
const KEY_VALUE = /\b(?:sk|rk|pk)_(?:test|live)_[A-Za-z0-9]{4,}|\bwhsec_[A-Za-z0-9]{4,}/;
const PROVIDER_HOST = /\bapi\.stripe\.com\b|\bapi\.paystack\.co\b/;
const FILES =
  /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|json|jsonc|html|toml|yml|yaml|example)$|\.dev\.vars/;

function filesOutsideHub(): string[] {
  return [
    ...workspaceRoots().flatMap((root) => sourceFiles(root, FILES)),
    path.join(repoRoot, ".dev.vars.example"),
    path.join(repoRoot, ".github", "workflows", "check.yml"),
  ].filter((f) => !f.startsWith(HUB_DIR + path.sep) && f !== SELF);
}

const rel = (f: string) => path.relative(repoRoot, f);
const sdkOf = (spec: string) =>
  spec
    .split("/")
    .slice(0, spec.startsWith("@") ? 2 : 1)
    .join("/");

describe("payment keys and providers are confined to services/billing-hub", () => {
  it("detects key names, keys, SDKs and provider hosts", () => {
    expect(KEY_NAME.test("PAYSTACK_SECRET_KEY")).toBe(true);
    expect(KEY_NAME.test("STRIPE_WEBHOOK_SECRET")).toBe(true);
    expect(KEY_NAME.test("HUB_EVENT_SECRET")).toBe(false);
    expect(KEY_VALUE.test("sk_test_51Habc")).toBe(true);
    expect(KEY_VALUE.test("whsec_abcd1234")).toBe(true);
    expect(PAYMENT_SDKS.test(sdkOf("@paystack/paystack-sdk"))).toBe(true);
    expect(PAYMENT_SDKS.test("stripe")).toBe(true);
    expect(PAYMENT_SDKS.test("stripes")).toBe(false);
    expect(PROVIDER_HOST.test("https://api.stripe.com/v1")).toBe(true);
  });

  it("no payment key name, key, SDK import, dependency or provider host outside the hub", () => {
    const problems: string[] = [];
    for (const file of filesOutsideHub()) {
      let text: string;
      try {
        text = readFileSync(file, "utf8");
      } catch {
        continue;
      }
      if (KEY_NAME.test(text)) problems.push(`${rel(file)}: payment key name`);
      if (KEY_VALUE.test(text)) problems.push(`${rel(file)}: payment key value`);
      if (PROVIDER_HOST.test(text)) problems.push(`${rel(file)}: payment provider API host`);
      if (/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(file))
        for (const spec of importSpecifiers(text))
          if (PAYMENT_SDKS.test(sdkOf(spec))) problems.push(`${rel(file)}: imports ${spec}`);
      if (file.endsWith("package.json")) {
        const pkg = JSON.parse(text) as Record<string, Record<string, string> | undefined>;
        for (const field of ["dependencies", "devDependencies", "peerDependencies"])
          for (const dep of Object.keys(pkg[field] ?? {}))
            if (PAYMENT_SDKS.test(dep)) problems.push(`${rel(file)}: depends on ${dep}`);
      }
    }
    expect(problems).toEqual([]);
  });
});
