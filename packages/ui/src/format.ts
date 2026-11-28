import {
  type FieldMeta,
  formatMoney,
  formatPrecise,
  getPath,
  humanize,
  type Money,
  minorDigits,
  type PreciseMoney,
} from "@kit/core";

export function isMoney(value: unknown): value is Money {
  return !!value && typeof value === "object" && "amountMinor" in value && "currency" in value;
}

export function isPrecise(value: unknown): value is PreciseMoney {
  return !!value && typeof value === "object" && "amountMicros" in value && "currency" in value;
}

export function isQuantity(value: unknown): value is { qty: number; unit: string } {
  return !!value && typeof value === "object" && "qty" in value && "unit" in value;
}

/** Display text for a value, using the field's widget format. Never throws. */
export function formatValue(
  value: unknown,
  meta?: Pick<FieldMeta, "format">,
  options: { currency?: boolean } = {},
): string {
  if (value === null || value === undefined || value === "") return "—";
  const format = meta?.format;
  if (isMoney(value))
    return options.currency === false
      ? formatMoney(value)
      : `${formatMoney(value)} ${value.currency}`;
  if (isPrecise(value))
    return options.currency === false
      ? formatPrecise(value)
      : `${formatPrecise(value)} ${value.currency}`;
  if (isQuantity(value)) return `${value.qty} ${value.unit}`;
  if (format === "date" && typeof value === "string") {
    const d = new Date(`${value}T00:00:00Z`);
    return Number.isNaN(d.getTime())
      ? value
      : d.toLocaleDateString("en-GB", {
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        });
  }
  if (format === "enum" && typeof value === "string") return humanize(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return value.toLocaleString("en-US");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** "1284.50" → minor units for the currency, or null when the text is not a plain amount. */
export function parseMoneyInput(text: string, currency: string): number | null {
  const clean = text.replace(/[,\s]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(clean)) return null;
  const digits = minorDigits(currency);
  const [int = "0", frac = ""] = clean.replace("-", "").split(".");
  if (frac.length > digits) return null;
  const minor = Number(int) * 10 ** digits + Number(frac.padEnd(digits, "0") || "0");
  return clean.startsWith("-") ? -minor : minor;
}

export function moneyInputText(value: Money | PreciseMoney | null | undefined): string {
  if (!value) return "";
  if (isPrecise(value)) return formatPrecise(value, 4).replace(/,/g, "");
  const digits = minorDigits(value.currency);
  const sign = value.amountMinor < 0 ? "-" : "";
  const abs = Math.abs(value.amountMinor)
    .toString()
    .padStart(digits + 1, "0");
  return digits === 0 ? `${sign}${abs}` : `${sign}${abs.slice(0, -digits)}.${abs.slice(-digits)}`;
}

/** Reads a column path from an item: "kind", "status" or a data field. */
export function itemValue(
  item: { kind: string; status: string; data: unknown },
  path: string,
): unknown {
  if (path === "kind") return item.kind;
  if (path === "status") return item.status;
  return getPath(item.data, path);
}

export function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const minutes = Math.round(diff / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export const STATUS_LABEL: Record<string, string> = {
  received: "Received",
  processing: "Processing",
  ready_for_review: "Ready for review",
  in_review: "In review",
  approved: "Approved",
  exported: "Exported",
  failed: "Failed",
  cancelled: "Cancelled",
  proposed: "Proposed",
  edited: "Edited",
  rejected: "Rejected",
};
