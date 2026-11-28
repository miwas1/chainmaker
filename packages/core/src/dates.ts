export type DateOrder = "dmy" | "mdy" | "ymd";

export type DateParse =
  | { ok: true; date: string }
  | { ok: false; reason: "empty" | "invalid" | "ambiguous" };

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function iso(y: number, m: number, d: number): DateParse {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return { ok: false, reason: "invalid" };
  }
  return {
    ok: true,
    date: `${y.toString().padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
  };
}

function year(y: string): number {
  const n = Number(y);
  return y.length === 2 ? 2000 + n : n;
}

/**
 * Parses a printed date to ISO `YYYY-MM-DD`. Numeric dates where day and month could swap
 * (03/04/2026) are `ambiguous` unless the org's date order is known. Never guesses.
 */
export function parseDate(printed: string, options: { order?: DateOrder } = {}): DateParse {
  const s = printed.normalize("NFKC").trim().replace(/,/g, " ").replace(/\s+/g, " ");
  if (!s) return { ok: false, reason: "empty" };

  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));

  m = s.match(/^(\d{1,2})[ -]([A-Za-z]{3,9})\.?[ -](\d{2}|\d{4})$/);
  if (m) {
    const month =
      MONTHS[(m[2] ?? "").slice(0, 4).toLowerCase()] ??
      MONTHS[(m[2] ?? "").slice(0, 3).toLowerCase()];
    return month ? iso(year(m[3] ?? ""), month, Number(m[1])) : { ok: false, reason: "invalid" };
  }
  m = s.match(/^([A-Za-z]{3,9})\.? (\d{1,2}) (\d{4})$/);
  if (m) {
    const month = MONTHS[(m[1] ?? "").slice(0, 3).toLowerCase()];
    return month ? iso(Number(m[3]), month, Number(m[2])) : { ok: false, reason: "invalid" };
  }

  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = year(m[3] ?? "");
    if (options.order === "dmy") return iso(y, b, a);
    if (options.order === "mdy") return iso(y, a, b);
    if (a > 12 && b <= 12) return iso(y, b, a);
    if (b > 12 && a <= 12) return iso(y, a, b);
    if (a === b) return iso(y, a, b);
    return { ok: false, reason: "ambiguous" };
  }
  return { ok: false, reason: "invalid" };
}
