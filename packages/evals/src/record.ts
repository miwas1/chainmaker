import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AnyPack, CheckSettings, RunInfo } from "@kit/core";
import { createLlm, createRecorder, type DriverRequest, llmConfigFromEnv } from "@kit/llm";
import { fsCacheStore } from "@kit/llm/node";
import {
  createReferenceAccessor,
  importReference,
  type PipelineResult,
  prepareDocument,
  runPipelineInMemory,
} from "@kit/pipeline";

/** One synthetic case: documents per input kind, reference files, the answer and scripted model output. */
export interface SyntheticCase {
  id: string;
  inputs: { kind: string; filename: string; bytes: Uint8Array; contentType?: string }[];
  reference: Record<string, { filename: string; bytes: Uint8Array }>;
  expected: unknown;
  meta: { tags?: string[]; settings?: Partial<CheckSettings> } & Record<string, unknown>;
  /** What the scripted model answers for each input file, keyed by filename. */
  scripted: Record<string, unknown>;
  /**
   * What the scripted model answers to `ctx.match` calls, keyed by the query text: a candidate
   * id with a confidence, or `null` to abstain. A match call with no entry abstains.
   */
  matches?: Record<string, { choice: string | null; confidence: "high" | "low" } | null>;
}

/** Email metadata in a case's meta.json (`intake`) becomes `ctx.run`; otherwise a replay run. */
export function runInfoFromMeta(meta: Record<string, unknown>): RunInfo {
  const intake = meta.intake as
    | { from?: string; fromName?: string | null; subject?: string | null }
    | undefined;
  return intake?.from
    ? {
        channel: "email",
        email: {
          from: intake.from,
          fromName: intake.fromName ?? null,
          subject: intake.subject ?? null,
        },
      }
    : { channel: "replay", email: null };
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Writes case folders and records the scripted model's answers into fixtures/llm-cache through
 * the real createLlm record path, so tests replay them exactly like real recordings.
 */
export async function recordSyntheticCases(args: {
  productDir: string;
  pack: AnyPack;
  cases: SyntheticCase[];
  onCase?: (c: SyntheticCase, result: PipelineResult) => void;
}): Promise<void> {
  const casesDir = path.join(args.productDir, "fixtures", "cases");
  const cacheDir = path.join(args.productDir, "fixtures", "llm-cache");
  rmSync(casesDir, { recursive: true, force: true });
  rmSync(cacheDir, { recursive: true, force: true });
  const store = fsCacheStore(cacheDir);
  const multiInput = Object.keys(args.pack.inputs).length > 1;

  for (const c of args.cases) {
    const dir = path.join(casesDir, c.id);
    for (const input of c.inputs) {
      const folder = multiInput ? path.join(dir, "inputs", input.kind) : path.join(dir, "inputs");
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, input.filename), input.bytes);
    }
    mkdirSync(path.join(dir, "reference"), { recursive: true });
    for (const [name, file] of Object.entries(c.reference)) {
      writeFileSync(
        path.join(dir, "reference", `${name}${path.extname(file.filename)}`),
        file.bytes,
      );
    }
    writeFileSync(path.join(dir, "expected.json"), `${JSON.stringify(c.expected, null, 2)}\n`);
    writeFileSync(
      path.join(dir, "meta.json"),
      `${JSON.stringify({ ...c.meta, recordedWith: "scripted" }, null, 2)}\n`,
    );

    const byHash = new Map<string, unknown>();
    for (const input of c.inputs)
      byHash.set(await sha256Hex(input.bytes), c.scripted[input.filename]);
    const answerFor = async (req: DriverRequest) => {
      if (req.meta.step.startsWith("match:")) {
        const text = req.parts.find((p) => p.type === "text")?.text ?? "";
        const query = text.match(/^Item: (.*)$/m)?.[1] ?? "";
        const scripted = c.matches?.[query];
        return scripted
          ? { ...scripted, reason: "scripted" }
          : { choice: null, confidence: "low", reason: "scripted abstention" };
      }
      for (const part of req.parts) {
        if (part.type === "file") {
          const hit = byHash.get(await sha256Hex(part.data));
          if (hit !== undefined) return hit;
        }
        if (part.type === "text") {
          for (const input of c.inputs) {
            if (
              part.text.includes(`Spreadsheet: ${input.filename}`) ||
              part.text.includes(`Document: ${input.filename}`)
            )
              return c.scripted[input.filename];
          }
        }
      }
      throw new Error(`${c.id}: no scripted answer for step ${req.meta.step}`);
    };
    const llm = createLlm(
      llmConfigFromEnv({ ANTHROPIC_API_KEY: "scripted", GEMINI_API_KEY: "scripted" }),
      {
        driver: {
          call: async (req) => ({
            object: await answerFor(req),
            inputTokens: 1200,
            outputTokens: 300,
          }),
        },
        recorder: createRecorder("record", store),
      },
    );
    const reference: Record<string, ReturnType<typeof createReferenceAccessor>> = {};
    for (const [name, def] of Object.entries(args.pack.reference)) {
      const file = c.reference[name];
      if (!file) throw new Error(`${c.id}: missing reference ${name}`);
      const prepared = await prepareDocument({
        documentId: `ref-${name}`,
        filename: file.filename,
        bytes: file.bytes,
        inputKind: name,
      });
      const imported = importReference(def, prepared);
      if (imported.fatal) throw new Error(`${c.id}: reference ${name}: ${imported.fatal}`);
      reference[name] = createReferenceAccessor({
        setId: name,
        version: 1,
        rows: imported.rows.map((r, i) => ({ ...r, id: `${name}-${i}` })),
        normalize: def.normalizeKey,
      });
    }
    const result = await runPipelineInMemory({
      pack: args.pack,
      documents: c.inputs.map((i) => ({
        documentId: `${c.id}:${i.filename}`,
        filename: i.filename,
        contentType: i.contentType,
        bytes: i.bytes,
        inputKind: i.kind,
      })),
      reference,
      llm,
      settings: { currency: "USD", locale: "en", ...c.meta.settings },
      meta: { runId: c.id },
      newId: (i) => `item-${i}`,
      run: runInfoFromMeta(c.meta),
    });
    args.onCase?.(c, result);
  }
}
