/** Key normalisation for lookups: NFKC, uppercase, letters and digits only. "inv-001 " → "INV001". */
export function normalizeKey(value: string): string {
  return value
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/** Text normalisation for quote matching: case, whitespace, quotes and dashes. */
export function normalizeText(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/ /g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const LEGAL_SUFFIXES =
  /\b(ltd|limited|plc|inc|incorporated|llc|llp|co|company|corp|corporation|gmbh|bv|sa|pty|nig|nigeria)\b\.?/g;

/** Company name normalisation: "Northwind Fasteners Ltd." → "northwind fasteners". */
export function normalizeName(value: string): string {
  return normalizeText(value)
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .replace(LEGAL_SUFFIXES, " ")
    .replace(/\s+/g, " ")
    .trim();
}
