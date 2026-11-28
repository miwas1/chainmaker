import { z } from "zod";
import { type Money, minorDigits } from "./money";

/**
 * Unit prices after normalisation are rarely whole minor units ($12.50 per box of 100 is
 * $0.125 each). They are kept as integer micro-units (1e-6 of the major unit) so arithmetic
 * stays in integers. Rounding happens once, half-even, at each division.
 * @provisional
 */
export interface PreciseMoney {
  amountMicros: number;
  currency: string;
}

/** Schema for `PreciseMoney` in item schemas. @provisional */
export const PreciseMoneySchema = z.object({
  amountMicros: z.number().int(),
  currency: z.string().length(3),
});

function roundHalfEven(numerator: bigint, denominator: bigint): bigint {
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  let q = n / d;
  const r = n % d;
  if (r * 2n > d || (r * 2n === d && q % 2n === 1n)) q += 1n;
  return negative ? -q : q;
}

function safe(value: bigint): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new Error("Amount out of range");
  return n;
}

export function toPrecise(m: Money): PreciseMoney {
  return {
    amountMicros: m.amountMinor * 10 ** (6 - minorDigits(m.currency)),
    currency: m.currency,
  };
}

/** Rounds to whole minor units (half-even), for display totals and exports. */
export function toMoney(p: PreciseMoney): Money {
  const factor = BigInt(10 ** (6 - minorDigits(p.currency)));
  return { amountMinor: safe(roundHalfEven(BigInt(p.amountMicros), factor)), currency: p.currency };
}

/** Exact decimal string ("1650.25") as a fraction, so rates never pass through floats. */
export function parseDecimal(text: string): { numerator: bigint; denominator: bigint } | null {
  const clean = text.trim().replace(/,/g, "");
  const m = clean.match(/^(-?)(\d+)(?:\.(\d+))?$/);
  if (!m) return null;
  const frac = m[3] ?? "";
  const numerator = BigInt(`${m[1]}${m[2]}${frac}`);
  return { numerator, denominator: 10n ** BigInt(frac.length) };
}

/** Multiplies by an exact decimal (a quantity, a rate, a factor). */
export function multiplyPrecise(
  p: PreciseMoney,
  factor: string | number,
  currency = p.currency,
): PreciseMoney {
  const f = parseDecimal(String(factor));
  if (!f) throw new Error(`Not a decimal: ${factor}`);
  return {
    amountMicros: safe(roundHalfEven(BigInt(p.amountMicros) * f.numerator, f.denominator)),
    currency,
  };
}

/** Divides by an exact decimal (pack size, quantity). */
export function dividePrecise(p: PreciseMoney, divisor: string | number): PreciseMoney {
  const d = parseDecimal(String(divisor));
  if (!d || d.numerator === 0n) throw new Error(`Cannot divide by ${divisor}`);
  return {
    amountMicros: safe(roundHalfEven(BigInt(p.amountMicros) * d.denominator, d.numerator)),
    currency: p.currency,
  };
}

export function addPrecise(a: PreciseMoney, b: PreciseMoney): PreciseMoney {
  if (a.currency !== b.currency)
    throw new Error(`Currency mismatch: ${a.currency} vs ${b.currency}`);
  return { amountMicros: a.amountMicros + b.amountMicros, currency: a.currency };
}

/** "0.1250" style text with up to `decimals` places. */
export function formatPrecise(p: PreciseMoney, decimals = 4): string {
  const scaled = roundHalfEven(BigInt(p.amountMicros), BigInt(10 ** (6 - decimals)));
  const negative = scaled < 0n;
  const abs = (negative ? -scaled : scaled).toString().padStart(decimals + 1, "0");
  const int = abs.slice(0, -decimals).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${int}.${abs.slice(-decimals)}`;
}
