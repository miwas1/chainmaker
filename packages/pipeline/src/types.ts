import type { DocType, Flag } from "@kit/core";

export interface PreparedPage {
  page: number;
  text: string;
  /** Almost no text: treated as a scan, quotes on it cannot be verified. */
  scanned: boolean;
}

export interface PreparedSheet {
  name: string;
  rows: { row: number; cells: string[] }[];
}

/** Result of the prepare stage for one document. Stored as JSON in R2. */
export interface PreparedDocument {
  documentId: string;
  filename: string;
  type: DocType | "unknown";
  sha256: string;
  size: number;
  pageCount: number;
  pages?: PreparedPage[];
  sheets?: PreparedSheet[];
  text?: string;
  mediaType: string;
  /** document_unreadable and similar; a document with a block flag is not extracted. */
  problems: Flag[];
}

export interface DocumentInput {
  documentId: string;
  filename: string;
  contentType?: string;
  bytes: Uint8Array;
  inputKind: string;
}
