import { z } from "zod";

/** Money is integer minor units plus an ISO 4217 currency. Never floating point. */
export interface Money {
  amountMinor: number;
  currency: string;
}

/** Schema for `Money` in item and summary schemas. The UI formats fields of this shape as money. */
export const MoneySchema = z.object({
  amountMinor: z.number().int(),
  currency: z.string().length(3),
});

const MINOR_DIGITS: Record<string, number> = {
  BHD: 3,
  IQD: 3,
  JOD: 3,
  KWD: 3,
  LYD: 3,
  OMR: 3,
  TND: 3,
  BIF: 0,
  CLP: 0,
  DJF: 0,
  GNF: 0,
  ISK: 0,
  JPY: 0,
  KMF: 0,
  KRW: 0,
  PYG: 0,
  RWF: 0,
  UGX: 0,
  VND: 0,
  VUV: 0,
  XAF: 0,
  XOF: 0,
  XPF: 0,
};

export function minorDigits(currency: string): number {
  // "XXX6" is an internal pseudo-currency for micro-unit inputs (6 decimals).
  if (currency === "XXX6") return 6;
  return MINOR_DIGITS[currency.toUpperCase()] ?? 2;
}

const SYMBOLS: Record<string, string> = {
  "₦": "NGN",
  "£": "GBP",
  "€": "EUR",
  "₹": "INR",
  "¥": "JPY",
  "₵": "GHS",
  KSh: "KES",
  R: "ZAR",
};

/** Maps a printed currency marker to ISO 4217. `$` is ambiguous and returns null. */
export function currencyFromMarker(marker: string): string | null {
  const trimmed = marker.trim();
  if (/^[A-Za-z]{3}$/.test(trimmed)) return trimmed.toUpperCase();
  return SYMBOLS[trimmed] ?? null;
}

export type AmountParse =
  | { ok: true; minor: number; negative: boolean }
  | { ok: false; reason: "empty" | "invalid" | "ambiguous" };

/**
 * Parses an amount as printed: "1,284.50", "(250.00)", "250.00 CR", "-1 284,50", "₦12,000".
 * Credit markers (CR, parentheses, minus) set `negative`. Separators that could mean either
 * thousands or decimals are reported as ambiguous instead of guessed.
 */
export function parseAmount(
  printed: string,
  currency: string,
  options: { decimal?: "." | "," } = {},
): AmountParse {
  let s = printed.normalize("NFKC").trim();
  if (!s) return { ok: false, reason: "empty" };
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (/\bCR\.?$/i.test(s)) {
    negative = true;
    s = s.replace(/\bCR\.?$/i, "");
  } else if (/\bDR\.?$/i.test(s)) {
    s = s.replace(/\bDR\.?$/i, "");
  }
  s = s.replace(/[A-Za-z₦£€₹¥₵$]+/g, "").replace(/[\s ']/g, "");
  if (s.startsWith("-") || s.startsWith("−")) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.endsWith("-")) {
    negative = !negative;
    s = s.slice(0, -1);
  }
  if (!/^[0-9.,]+$/.test(s) || !/[0-9]/.test(s)) return { ok: false, reason: "invalid" };

  const digits = minorDigits(currency);
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  let decimalSep: "." | "," | null = null;
  if (lastDot >= 0 && lastComma >= 0) {
    decimalSep = lastDot > lastComma ? "." : ",";
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? "." : ",";
    const count = s.split(sep).length - 1;
    const after = s.length - s.lastIndexOf(sep) - 1;
    if (count > 1) decimalSep = null;
    else if (after === 3) {
      // "1,234" or "1.234": thousands, unless that separator is the declared decimal mark.
      if (options.decimal === sep) decimalSep = sep;
      else if (options.decimal || sep === ",") decimalSep = null;
      else return { ok: false, reason: "ambiguous" };
    } else decimalSep = sep;
  }
  let intPart = s;
  let fracPart = "";
  if (decimalSep) {
    const idx = s.lastIndexOf(decimalSep);
    intPart = s.slice(0, idx);
    fracPart = s.slice(idx + 1);
  }
  const thousands = decimalSep === "." ? "," : decimalSep === "," ? "." : /[.,]/;
  intPart = intPart.split(thousands).join("");
  if (!/^\d*$/.test(intPart) || !/^\d*$/.test(fracPart)) return { ok: false, reason: "invalid" };
  if (fracPart.length > digits) return { ok: false, reason: "ambiguous" };
  const minor = Number(intPart || "0") * 10 ** digits + Number(fracPart.padEnd(digits, "0") || "0");
  if (!Number.isSafeInteger(minor)) return { ok: false, reason: "invalid" };
  return { ok: true, minor, negative };
}

export function money(amountMinor: number, currency: string): Money {
  if (!Number.isSafeInteger(amountMinor))
    throw new Error("Money amounts must be integers (minor units)");
  return { amountMinor, currency: currency.toUpperCase() };
}

function sameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency)
    throw new Error(`Currency mismatch: ${a.currency} vs ${b.currency}`);
}

export function addMoney(a: Money, b: Money): Money {
  sameCurrency(a, b);
  return money(a.amountMinor + b.amountMinor, a.currency);
}

export function subMoney(a: Money, b: Money): Money {
  sameCurrency(a, b);
  return money(a.amountMinor - b.amountMinor, a.currency);
}

export function sumMoney(values: Money[], currency: string): Money {
  return values.reduce((acc, v) => addMoney(acc, v), money(0, currency));
}

/** "1284.50" — plain decimal string, for exports. */
export function moneyToDecimal(m: Money): string {
  const digits = minorDigits(m.currency);
  const sign = m.amountMinor < 0 ? "-" : "";
  const abs = Math.abs(m.amountMinor)
    .toString()
    .padStart(digits + 1, "0");
  return digits === 0 ? `${sign}${abs}` : `${sign}${abs.slice(0, -digits)}.${abs.slice(-digits)}`;
}

/** "1,284.50" — grouped, for display. */
export function formatMoney(m: Money): string {
  const [int = "0", frac] = moneyToDecimal(m).replace("-", "").split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${m.amountMinor < 0 ? "-" : ""}${grouped}${frac ? `.${frac}` : ""}`;
}
