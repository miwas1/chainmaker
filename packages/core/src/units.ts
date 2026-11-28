import { normalizeText } from "./normalize";

/**
 * Units and pack sizes, parsed in code. "box of 100", "pack of 50", "per 100", "100/box" give a
 * factor to the base unit; anything unclear is reported, never guessed.
 * @provisional
 */

const EACH = new Set([
  "each",
  "ea",
  "pc",
  "pcs",
  "piece",
  "pieces",
  "unit",
  "units",
  "item",
  "items",
  "no",
  "nos",
  "nr",
  "1",
]);
const PACK_WORDS =
  "box|boxes|pack|packs|pk|carton|cartons|ctn|case|cases|bag|bags|roll|rolls|bundle|bundles|tin|tins|tub|tubs|set|sets";

export interface UnitParse {
  /** Canonical base unit ("each", or the unit itself when it is not a pack). */
  base: string;
  /** How many base units one quoted unit holds. */
  factor: number;
}

export type UnitResult =
  | { ok: true; unit: UnitParse }
  | { ok: false; reason: "empty" | "pack_size_missing" | "unknown" };

export function normalizeUnit(text: string): string {
  return normalizeText(text)
    .replace(/[.]/g, "")
    .replace(/^per\s+/, "")
    .trim();
}

/**
 * Parses a printed unit. Known conversions (kg → g, m → mm) come from the product's reference
 * data via `extra`: normalised unit → { base, factor }.
 */
export function parseUnit(
  text: string | null | undefined,
  extra: Record<string, UnitParse> = {},
): UnitResult {
  const u = normalizeUnit(text ?? "");
  if (!u) return { ok: false, reason: "empty" };
  if (EACH.has(u)) return { ok: true, unit: { base: "each", factor: 1 } };
  const known = extra[u];
  if (known) return { ok: true, unit: known };
  let m = u.match(
    new RegExp(
      `^(?:${PACK_WORDS})\\s*(?:of|x)?\\s*(\\d+)(?:\\s*(?:each|ea|pcs?|pieces?|units?))?$`,
    ),
  );
  if (m?.[1]) return { ok: true, unit: { base: "each", factor: Number(m[1]) } };
  m = u.match(new RegExp(`^(\\d+)\\s*(?:pcs?|ea|each|units?)?\\s*(?:/|per)\\s*(?:${PACK_WORDS})$`));
  if (m?.[1]) return { ok: true, unit: { base: "each", factor: Number(m[1]) } };
  m = u.match(/^(\d+)\s*(?:pcs?|ea|each|units?)?$/);
  if (m?.[1]) return { ok: true, unit: { base: "each", factor: Number(m[1]) } };
  if (new RegExp(`^(?:${PACK_WORDS})$`).test(u)) return { ok: false, reason: "pack_size_missing" };
  return { ok: false, reason: "unknown" };
}

/** Parses "100 / 500 / 1,000" or "100, 500 and 1000" into quantities. */
export function parseQuantityList(text: string | null | undefined): number[] {
  return (text ?? "")
    .replace(/(\d),(\d{3})/g, "$1$2")
    .split(/[\s]*(?:\/|,|;|\band\b|\|)[\s]*/i)
    .map((t) => Number(t.replace(/[^\d.]/g, "")))
    .filter((n) => Number.isFinite(n) && n > 0);
}

export type LeadTime =
  | { ok: true; days: number; range: boolean }
  | { ok: false; reason: "empty" | "vague" };

/** "10 working days" → 14, "2-3 weeks" → 21 (upper end, flagged as a range), "ex stock" → 0. */
export function parseLeadTime(text: string | null | undefined): LeadTime {
  const t = normalizeText(text ?? "");
  if (!t) return { ok: false, reason: "empty" };
  if (/\b(ex|from|in)\s*stock\b|\bimmediate(ly)?\b|\bsame day\b/.test(t))
    return { ok: true, days: 0, range: false };
  const m = t.match(
    /(\d+)(?:\s*(?:-|to|–)\s*(\d+))?\s*(working days?|business days?|days?|weeks?|wks?|months?)/,
  );
  if (!m?.[1] || !m[3]) return { ok: false, reason: "vague" };
  const n = Number(m[2] ?? m[1]);
  const unit = m[3];
  const days =
    unit.startsWith("working") || unit.startsWith("business")
      ? Math.ceil((n * 7) / 5)
      : unit.startsWith("w")
        ? n * 7
        : unit.startsWith("month")
          ? n * 30
          : n;
  return { ok: true, days, range: m[2] !== undefined };
}
