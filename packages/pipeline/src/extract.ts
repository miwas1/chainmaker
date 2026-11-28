import type { Flag, InputDefinition } from "@kit/core";
import { type CallMeta, type Llm, LlmUnavailableError, type Part } from "@kit/llm";
import { PDFDocument } from "pdf-lib";
import { KIT_EXTRACTION_PREAMBLE } from "./preamble";
import { sheetsToText } from "./sheet";
import type { PreparedDocument } from "./types";

export interface ExtractionOutcome {
  status: "ok" | "failed" | "skipped";
  /** Model-facing object (quotes, pages, rows), page numbers relative to the whole document. */
  raw: unknown | null;
  model: string | null;
  callIds: string[];
  flags: Flag[];
}

function documentParts(prepared: PreparedDocument, bytes: Uint8Array): Part[] {
  switch (prepared.type) {
    case "pdf":
    case "image":
      return [
        { type: "file", mediaType: prepared.mediaType, data: bytes, filename: prepared.filename },
      ];
    case "xlsx":
    case "csv":
      return [{ type: "text", text: sheetsToText(prepared.filename, prepared.sheets ?? []) }];
    case "text":
      return [
        { type: "text", text: `Document: ${prepared.filename}\n---\n${prepared.text ?? ""}\n---` },
      ];
    default:
      return [];
  }
}

/** Splits a PDF into page ranges no longer than `maxPages`. */
export async function splitPdf(
  bytes: Uint8Array,
  maxPages: number,
): Promise<{ firstPage: number; bytes: Uint8Array }[]> {
  const source = await PDFDocument.load(bytes, { ignoreEncryption: false });
  const total = source.getPageCount();
  const chunks: { firstPage: number; bytes: Uint8Array }[] = [];
  for (let start = 0; start < total; start += maxPages) {
    const doc = await PDFDocument.create();
    const indices = Array.from({ length: Math.min(maxPages, total - start) }, (_, i) => start + i);
    for (const page of await doc.copyPages(source, indices)) doc.addPage(page);
    chunks.push({ firstPage: start + 1, bytes: await doc.save() });
  }
  return chunks;
}

/** Adds `offset` to every `page` locator in a model-facing object. */
export function offsetPages(value: unknown, offset: number): unknown {
  if (offset === 0 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => offsetPages(v, offset));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = k === "page" && typeof v === "number" ? v + offset : offsetPages(v, offset);
  }
  return out;
}

const isLocated = (v: unknown) => v !== null && typeof v === "object" && "quote" in (v as object);

/** Default merge of chunk results: arrays concatenate; other values take the first non-null. */
export function mergeExtractions(parts: unknown[]): unknown {
  const present = parts.filter((p) => p !== null && p !== undefined);
  if (present.length <= 1) return present[0] ?? null;
  if (present.every(Array.isArray)) return (present as unknown[][]).flat();
  if (present.every((p) => typeof p === "object" && !Array.isArray(p))) {
    if (present.every(isLocated)) {
      return (
        present.find(
          (p) =>
            (p as { value?: unknown }).value !== null &&
            (p as { value?: unknown }).value !== undefined,
        ) ?? present[0]
      );
    }
    const keys = new Set(present.flatMap((p) => Object.keys(p as object)));
    return Object.fromEntries(
      [...keys].map((k) => [
        k,
        mergeExtractions(present.map((p) => (p as Record<string, unknown>)[k])),
      ]),
    );
  }
  return present[0];
}

/**
 * Extract stage for one document: PDFs and images go to the model as files, spreadsheets and
 * text as text with row numbers. PDFs over the provider page limit are split by page range
 * and merged.
 */
export async function extractDocument(args: {
  input: InputDefinition;
  prepared: PreparedDocument;
  bytes: Uint8Array;
  llm: Llm;
  meta: CallMeta;
}): Promise<ExtractionOutcome> {
  const { input, prepared, bytes, llm, meta } = args;
  if (prepared.problems.some((p) => p.severity === "block")) {
    return { status: "skipped", raw: null, model: null, callIds: [], flags: [] };
  }
  const system = `${KIT_EXTRACTION_PREAMBLE}\n\n${input.extract.prompt}`;
  const instruction: Part = {
    type: "text",
    text: "Extract the data from the document above according to the schema.",
  };
  const limits = llm.limits(input.extract.tier);

  const chunks =
    prepared.type === "pdf" &&
    (prepared.pageCount > limits.maxPdfPages || bytes.byteLength > limits.maxFileBytes)
      ? await splitPdf(bytes, limits.maxPdfPages)
      : [{ firstPage: 1, bytes }];

  const results: unknown[] = [];
  const callIds: string[] = [];
  let model: string | null = null;
  for (const chunk of chunks) {
    try {
      const out = await llm.extract({
        tier: input.extract.tier,
        schema: input.extract.schema,
        system,
        parts: [...documentParts(prepared, chunk.bytes), instruction],
        meta: { ...meta, step: chunks.length > 1 ? `${meta.step}:p${chunk.firstPage}` : meta.step },
      });
      callIds.push(out.callId);
      model = out.model;
      if (!out.ok) {
        return {
          status: "failed",
          raw: null,
          model,
          callIds,
          flags: [
            {
              code: "schema_repair_failed",
              severity: "block",
              message:
                "The model's answer for this document did not match the expected structure, even after a retry. Review the document by hand.",
            },
          ],
        };
      }
      results.push(offsetPages(out.object, chunk.firstPage - 1));
    } catch (error) {
      if (error instanceof LlmUnavailableError) throw error;
      throw error;
    }
  }
  return { status: "ok", raw: mergeExtractions(results), model, callIds, flags: [] };
}
