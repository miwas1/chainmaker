/**
 * pnpm llm:smoke [--env-file <path>]
 *
 * Opt-in live test (costs a few cents). For each provider x transport combination that has
 * credentials, runs a text prompt, a structured extraction from a synthetic PDF, and the same
 * extraction from an image, then prints a pass/fail table. Also checks that every model ID in
 * the tier table appears in the provider's model list. Never prints secret values.
 */
import { existsSync, readFileSync } from "node:fs";
import {
  createLlm,
  DEFAULT_TIERS,
  type LlmConfig,
  type LlmEnv,
  listProviderModels,
  llmConfigFromEnv,
  type ModelRef,
  missingCredentials,
  type Provider,
  parseModelRef,
} from "@kit/llm";
import { SMOKE_INVOICE, smokeInvoicePdf, smokeInvoicePng } from "@kit/testing/node";
import { z } from "zod";

function loadEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m?.[1] && m[2] !== undefined) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

const args = process.argv.slice(2);
const envFileIndex = args.indexOf("--env-file");
const envFile =
  envFileIndex >= 0 ? args[envFileIndex + 1] : existsSync(".dev.vars") ? ".dev.vars" : undefined;
const env: LlmEnv = { ...(envFile ? loadEnvFile(envFile) : {}), ...process.env } as LlmEnv;

const Invoice = z.object({
  invoiceNumber: z.string().nullable(),
  invoiceDate: z.string().nullable().describe("ISO date YYYY-MM-DD"),
  totalDue: z.string().nullable().describe("as printed, without currency"),
});

const SYSTEM =
  "Extract the requested fields from the document. Return null when a value is absent or unclear. Do not infer.";

const allModels = new Set<ModelRef>(
  Object.values(DEFAULT_TIERS).flatMap((t) => [t.primary, t.fallback]),
);
const smokeModel: Record<Provider, ModelRef> = {
  anthropic: [...allModels].find((m) => m.startsWith("anthropic:")) as ModelRef,
  google: [...allModels].find((m) => m.startsWith("google:")) as ModelRef,
};

type Mode = { transport: "direct" | "gateway"; keys: "request" | "stored"; label: string };
const modes: Mode[] = [
  { transport: "direct", keys: "request", label: "direct" },
  { transport: "gateway", keys: "request", label: "gateway+request" },
  { transport: "gateway", keys: "stored", label: "gateway+stored" },
];

const rows: string[][] = [];
let failed = false;

function matches(object: z.infer<typeof Invoice>): boolean {
  return (
    object.invoiceNumber === SMOKE_INVOICE.invoiceNumber &&
    object.invoiceDate === SMOKE_INVOICE.invoiceDate &&
    (object.totalDue ?? "").replace(/[^0-9.]/g, "") ===
      SMOKE_INVOICE.totalDue.replace(/[^0-9.]/g, "")
  );
}

const pdf = await smokeInvoicePdf();
const png = smokeInvoicePng();

for (const provider of ["anthropic", "google"] as const) {
  // Model-list check (direct key needed).
  const direct = llmConfigFromEnv({ ...env, LLM_TRANSPORT: "direct" });
  if (missingCredentials(direct, provider).length === 0) {
    try {
      const listed = new Set(await listProviderModels(direct, provider));
      for (const ref of allModels) {
        const { provider: p, modelId } = parseModelRef(ref);
        if (p !== provider) continue;
        const ok = listed.has(modelId);
        if (!ok) failed = true;
        rows.push([provider, "model-list", modelId, ok ? "listed" : "NOT LISTED", "", ""]);
      }
    } catch (error) {
      failed = true;
      rows.push([provider, "model-list", "", `error: ${(error as Error).message}`, "", ""]);
    }
  }

  for (const mode of modes) {
    const base = llmConfigFromEnv({
      ...env,
      LLM_TRANSPORT: mode.transport,
      LLM_GATEWAY_KEYS: mode.keys,
    });
    const missing = missingCredentials(base, provider);
    if (missing.length > 0) {
      rows.push([provider, mode.label, "", `skipped (missing ${missing.join(", ")})`, "", ""]);
      continue;
    }
    const model = smokeModel[provider];
    const config: LlmConfig = {
      ...base,
      tiers: { ...base.tiers, balanced: { primary: model, fallback: model } },
    };
    const llm = createLlm(config, { retries: 1 });
    const meta = { step: "smoke", product: "llm-smoke" };
    const results: string[] = [];
    const t0 = Date.now();
    try {
      const text = await llm.generate({
        tier: "balanced",
        system: "Reply with exactly the word OK.",
        parts: [{ type: "text", text: "Say OK." }],
        meta,
      });
      results.push(/\bOK\b/.test(text.text) ? "pass" : "FAIL");
    } catch (error) {
      results.push(`FAIL (${(error as Error).name})`);
    }
    for (const [mediaType, data] of [
      ["application/pdf", pdf],
      ["image/png", png],
    ] as const) {
      try {
        const out = await llm.extract({
          tier: "balanced",
          schema: Invoice,
          system: SYSTEM,
          parts: [
            { type: "file", mediaType, data },
            { type: "text", text: "Extract invoiceNumber, invoiceDate and totalDue." },
          ],
          meta,
        });
        results.push(out.ok && matches(out.object) ? "pass" : "FAIL");
      } catch (error) {
        results.push(`FAIL (${(error as Error).name})`);
      }
    }
    if (results.some((r) => r !== "pass")) failed = true;
    rows.push([
      provider,
      mode.label,
      parseModelRef(model).modelId,
      ...results,
      `${Date.now() - t0} ms`,
    ]);
  }
}

const header = ["provider", "transport", "model", "text", "pdf", "image", "time"];
const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
const fmt = (r: string[]) => r.map((c, i) => (c ?? "").padEnd(widths[i] ?? 0)).join("  ");
console.log(fmt(header));
console.log(widths.map((w) => "-".repeat(w)).join("  "));
for (const r of rows) console.log(fmt(r));
process.exit(failed ? 1 : 0);
