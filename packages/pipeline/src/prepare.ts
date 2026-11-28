import type { Flag } from "@kit/core";
import { extractText, getDocumentProxy } from "unpdf";
import { detectDocType } from "./detect";
import { parseSheets } from "./sheet";
import type { DocumentInput, PreparedDocument } from "./types";

export interface PrepareOptions {
  /** Reject files larger than this. Default 25 MiB. */
  maxBytes?: number;
  /** Pages with fewer non-space characters than this count as scans. Default 16. */
  scannedThreshold?: number;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function unreadable(message: string): Flag {
  return { code: "document_unreadable", severity: "block", message };
}

/**
 * Prepare stage: hash, detect type, extract per-page PDF text or spreadsheet rows. Unreadable,
 * encrypted, empty and oversized files get a `document_unreadable` block flag.
 */
export async function prepareDocument(
  input: DocumentInput,
  options: PrepareOptions = {},
): Promise<PreparedDocument> {
  const maxBytes = options.maxBytes ?? 25 * 1024 * 1024;
  const threshold = options.scannedThreshold ?? 16;
  const { type, mediaType } = detectDocType(input.bytes, input.filename, input.contentType);
  const base: PreparedDocument = {
    documentId: input.documentId,
    filename: input.filename,
    type,
    mediaType,
    sha256: await sha256Hex(input.bytes),
    size: input.bytes.byteLength,
    pageCount: 0,
    problems: [],
  };
  if (input.bytes.byteLength === 0)
    return { ...base, problems: [unreadable("The file is empty.")] };
  if (input.bytes.byteLength > maxBytes) {
    return {
      ...base,
      problems: [
        unreadable(`The file is larger than the ${Math.round(maxBytes / 1048576)} MB limit.`),
      ],
    };
  }

  switch (type) {
    case "pdf": {
      try {
        const pdf = await getDocumentProxy(new Uint8Array(input.bytes));
        const { totalPages, text } = await extractText(pdf, { mergePages: false });
        const pages = text.map((t, i) => ({
          page: i + 1,
          text: t,
          scanned: t.replace(/\s+/g, "").length < threshold,
        }));
        return { ...base, pageCount: totalPages, pages };
      } catch (error) {
        const name = (error as Error)?.name ?? "";
        const message =
          /password/i.test(name) || /password/i.test(String(error))
            ? "The PDF is password-protected."
            : "The PDF could not be read.";
        return { ...base, problems: [unreadable(message)] };
      }
    }
    case "image":
      return { ...base, pageCount: 1, pages: [{ page: 1, text: "", scanned: true }] };
    case "xlsx":
    case "csv": {
      try {
        const sheets = parseSheets(input.bytes, type);
        if (sheets.every((s) => s.rows.length === 0))
          return { ...base, sheets, problems: [unreadable("The spreadsheet has no data.")] };
        return { ...base, pageCount: sheets.length, sheets };
      } catch {
        return { ...base, problems: [unreadable("The spreadsheet could not be read.")] };
      }
    }
    case "text": {
      const text = new TextDecoder().decode(input.bytes);
      if (!text.trim()) return { ...base, problems: [unreadable("The text is empty.")] };
      return { ...base, pageCount: 1, text };
    }
    default:
      return { ...base, problems: [unreadable("This file type is not supported.")] };
  }
}
