import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AnyPack, CheckSettings } from "@kit/core";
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
    });
    args.onCase?.(c, result);
  }
}
