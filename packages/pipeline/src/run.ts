import type {
  AnyPack,
  CheckContext,
  CheckSettings,
  ExtractedDocument,
  Flag,
  ReferenceAccessor,
  RunInfo,
} from "@kit/core";
import type { CallMeta, Llm } from "@kit/llm";
import { type Assembled, assemble } from "./assemble";
import { runChecks } from "./check";
import { type ExtractionOutcome, extractDocument } from "./extract";
import { createMatcher } from "./match";
import { prepareDocument } from "./prepare";
import type { DocumentInput, PreparedDocument } from "./types";
import { type VerificationResult, verifyExtraction } from "./verify";

export interface DocumentRun {
  input: Omit<DocumentInput, "bytes">;
  prepared: PreparedDocument;
  extraction: ExtractionOutcome;
  verification: VerificationResult | null;
}

export interface PipelineResult extends Assembled {
  documents: DocumentRun[];
}

/** Builds the `extracted` part of the check context from per-document results. */
export function extractedContext(
  pack: AnyPack,
  documents: DocumentRun[],
): Record<string, ExtractedDocument<unknown>[]> {
  const extracted: Record<string, ExtractedDocument<unknown>[]> = Object.fromEntries(
    Object.keys(pack.inputs).map((k) => [k, []]),
  );
  for (const doc of documents) {
    extracted[doc.input.inputKind] ??= [];
    extracted[doc.input.inputKind]?.push({
      documentId: doc.input.documentId,
      filename: doc.input.filename,
      inputKind: doc.input.inputKind,
      data: doc.verification?.data ?? null,
      flags: [
        ...doc.prepared.problems,
        ...doc.extraction.flags,
        ...(doc.verification?.flags ?? []),
      ],
    });
  }
  return extracted;
}

/** Document-level problems surface as run flags so they are never lost. */
export function documentRunFlags(documents: DocumentRun[]): Flag[] {
  return documents.flatMap((d) =>
    [...d.prepared.problems, ...d.extraction.flags].map((f) => ({
      ...f,
      message: `${d.input.filename}: ${f.message}`,
    })),
  );
}

/**
 * Runs every stage in memory: prepare → extract → verify → check → assemble. The replay CLI
 * and tests use this; the Workflow runs the same stage functions with persistence between.
 */
export async function runPipelineInMemory(args: {
  pack: AnyPack;
  documents: DocumentInput[];
  reference: Record<string, ReferenceAccessor<unknown>>;
  llm: Llm;
  settings: CheckSettings;
  meta: Omit<CallMeta, "step">;
  newId?: (index: number) => string;
  /** Defaults to a replay run with no email. */
  run?: RunInfo;
}): Promise<PipelineResult> {
  const { pack, llm } = args;
  const documents: DocumentRun[] = [];
  for (const doc of args.documents) {
    const input = pack.inputs[doc.inputKind];
    if (!input) throw new Error(`Unknown input kind "${doc.inputKind}"`);
    const prepared = await prepareDocument(doc);
    const extraction = await extractDocument({
      input,
      prepared,
      bytes: doc.bytes,
      llm,
      meta: { ...args.meta, step: `extract:${doc.inputKind}` },
    });
    const verification =
      extraction.status === "ok"
        ? verifyExtraction(input.extract.schema, extraction.raw, prepared)
        : null;
    const { bytes: _bytes, ...rest } = doc;
    documents.push({ input: rest, prepared, extraction, verification });
  }
  const ctx: CheckContext = {
    extracted: extractedContext(pack, documents),
    reference: args.reference,
    settings: args.settings,
    run: args.run ?? { channel: "replay", email: null },
    match: createMatcher(llm, args.meta),
  };
  const { drafts, runFlags } = await runChecks(pack, ctx);
  const assembled = assemble(
    pack,
    ctx,
    drafts,
    [...documentRunFlags(documents), ...runFlags],
    args.newId,
  );
  return { ...assembled, documents };
}
