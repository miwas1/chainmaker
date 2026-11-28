import type { DocType } from "@kit/core";

const startsWith = (bytes: Uint8Array, sig: number[]) => sig.every((b, i) => bytes[i] === b);

/** Detects the document type from magic bytes, then extension and content type. */
export function detectDocType(
  bytes: Uint8Array,
  filename: string,
  contentType = "",
): { type: DocType | "unknown"; mediaType: string } {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46]))
    return { type: "pdf", mediaType: "application/pdf" };
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return { type: "image", mediaType: "image/png" };
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { type: "image", mediaType: "image/jpeg" };
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && bytes[8] === 0x57)
    return { type: "image", mediaType: "image/webp" };
  if (
    startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) &&
    (ext === "xlsx" || contentType.includes("spreadsheet"))
  ) {
    return {
      type: "xlsx",
      mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    };
  }
  if (ext === "csv" || contentType.includes("csv")) return { type: "csv", mediaType: "text/csv" };
  if (ext === "txt" || ext === "eml" || contentType.startsWith("text/"))
    return { type: "text", mediaType: "text/plain" };
  return { type: "unknown", mediaType: contentType || "application/octet-stream" };
}
