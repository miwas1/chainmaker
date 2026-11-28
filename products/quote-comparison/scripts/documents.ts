import {
  addPrecise,
  dividePrecise,
  multiplyPrecise,
  normalizeKey,
  normalizeName,
  type PreciseMoney,
  toPrecise,
} from "@kit/core";
import {
  formatAmount,
  type PageLayout,
  renderScannedPdf,
  renderTextPdf,
  seededRandom,
} from "@kit/testing/node";
import { utils as xlsxUtils, write as xlsxWrite } from "xlsx";

/**
 * Synthetic quote requests and supplier replies with a known comparison grid.
 * Base currency NGN; suppliers quote in NGN, USD, EUR or GBP with the case's rates.
 */

export type QuoteFormat = "pdf" | "xlsx" | "text" | "scanned";

export interface SupplierSpec {
  name: string;
  format: QuoteFormat;
  currency: "NGN" | "USD" | "EUR" | "GBP";
  /** Printed unit for every line: "each", "box of 100", "pack of 50", "dozen", or "box" (no size). */
  unit: string;
  /** Freight wording: an amount in the quote currency, "included", "FOB Apapa", or "" (not stated). */
  freight: string;
  /** Lead time as printed; "TBC" is vague. */
  leadTime: string;
  /** Days after the request date the quote is valid for; negative means already expired. */
  validDays: number;
  /** Omit the currency line. */
  hideCurrency?: boolean;
  /** Leave out this tier index for every line. */
  skipTier?: number;
  /** Lines carry descriptions only (no item codes). */
  descriptionsOnly?: boolean;
  /** Price level relative to the others (1 = average). */
  priceLevel: number;
  exclusions?: string;
}

export interface QuoteCaseSpec {
  id: string;
  seed: number;
  tags?: string[];
  lines: { code: string; description: string; tiers: number[]; altDescription?: string }[];
  suppliers: SupplierSpec[];
  modelErrors?: { kind: "fabricated_price"; supplier: number; line: number }[];
}

export interface ExpectedCell {
  key: string;
  line: string;
  tierQty: number;
  supplier: string;
  quotedPriceMinor: number | null;
  unitPriceMicros: number | null;
  landedUnitCostMicros: number | null;
  leadTimeDays: number | null;
}

export interface GeneratedQuoteCase {
  spec: QuoteCaseSpec;
  request: { filename: string; bytes: Uint8Array; contentType: string };
  quotes: { filename: string; bytes: Uint8Array; contentType: string }[];
  rates: Uint8Array;
  units: Uint8Array;
  expected: {
    baseCurrency: string;
    cells: ExpectedCell[];
    summary: { suppliers: number; lines: number };
  };
  meta: { tags: string[]; settings: { currency: string; dateOrder: "dmy" } };
  /** Scripted model answers keyed by filename. */
  scripted: Record<string, unknown>;
}

export const RATES: Record<string, string> = {
  NGN: "1",
  USD: "1600.50",
  EUR: "1750.25",
  GBP: "2050.75",
};
const UNIT_FACTORS: Record<string, number> = {
  each: 1,
  "box of 100": 100,
  "pack of 50": 50,
  "box of 25": 25,
  dozen: 12,
};
const REQUEST_DATE = "2026-11-02";

const pad = (n: number) => String(n).padStart(2, "0");
function dmy(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}
function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function leadDays(text: string): number | null {
  const t = text.toLowerCase();
  if (/stock/.test(t)) return 0;
  const m = t.match(/(\d+)(?:\s*-\s*(\d+))?\s*(working days|days|weeks)/);
  if (!m?.[1] || !m[3]) return null;
  const n = Number(m[2] ?? m[1]);
  return m[3] === "working days" ? Math.ceil((n * 7) / 5) : m[3] === "weeks" ? n * 7 : n;
}

interface PricedLine {
  code: string | null;
  description: string;
  qty: number;
  unit: string;
  price: string;
  priceMinor: number;
}

function buildPrices(spec: QuoteCaseSpec) {
  const rand = seededRandom(spec.seed);
  const basePerEachNgn = spec.lines.map(() => 20_000 + Math.floor(rand() * 180_000)); // NGN minor units per each
  return spec.suppliers.map((s) => {
    const factor = UNIT_FACTORS[s.unit] ?? 100; // "box" without size is really 100, but not printed
    const lines: PricedLine[] = [];
    spec.lines.forEach((line, li) => {
      line.tiers.forEach((tier, ti) => {
        if (s.skipTier === ti) return;
        const perEachNgn = Math.round((basePerEachNgn[li] ?? 1) * s.priceLevel * (1 - 0.06 * ti));
        // Convert NGN to the quote currency at the case rate, rounded to whole minor units per quoted unit.
        const rate = Number(RATES[s.currency]);
        const perEachQuote = perEachNgn / rate;
        const priceMinor = Math.max(1, Math.round(perEachQuote * factor));
        lines.push({
          code: s.descriptionsOnly ? null : line.code,
          description: s.descriptionsOnly
            ? (line.altDescription ?? line.description)
            : line.description,
          qty: tier / factor,
          unit: s.unit,
          price: formatAmount(priceMinor),
          priceMinor,
        });
      });
    });
    return lines;
  });
}

function expectedCells(spec: QuoteCaseSpec, prices: PricedLine[][]): ExpectedCell[] {
  const maxTiers = Math.max(...spec.lines.map((l) => l.tiers.length));
  const tierTotals = Array.from({ length: maxTiers }, (_, i) =>
    spec.lines.reduce((n, l) => n + (l.tiers[i] ?? 0), 0),
  );
  const cells: ExpectedCell[] = [];
  spec.lines.forEach((line) => {
    line.tiers.forEach((tierQty, ti) => {
      spec.suppliers.forEach((s, si) => {
        const known = s.unit in UNIT_FACTORS && !s.hideCurrency;
        const quoted = (prices[si] ?? []).find(
          (p) =>
            (p.code
              ? p.code === line.code
              : p.description === (line.altDescription ?? line.description)) &&
            p.qty * (UNIT_FACTORS[s.unit] ?? 0) === tierQty,
        );
        let unitPrice: PreciseMoney | null = null;
        if (quoted && known) {
          const perBase = dividePrecise(
            toPrecise({ amountMinor: quoted.priceMinor, currency: s.currency }),
            UNIT_FACTORS[s.unit] ?? 1,
          );
          unitPrice = multiplyPrecise(perBase, RATES[s.currency] ?? "1", "NGN");
        }
        let freight: PreciseMoney | null = null;
        if (s.freight === "included") freight = { amountMicros: 0, currency: "NGN" };
        else if (/^\d/.test(s.freight) && !s.hideCurrency) {
          const minor = Math.round(Number(s.freight.replace(/,/g, "")) * 100);
          freight = multiplyPrecise(
            toPrecise({ amountMinor: minor, currency: s.currency }),
            RATES[s.currency] ?? "1",
            "NGN",
          );
        }
        const perUnit = freight ? dividePrecise(freight, tierTotals[ti] ?? tierQty) : null;
        cells.push({
          key: `${normalizeKey(line.code)}|${tierQty}|${normalizeName(s.name)}`,
          line: line.code,
          tierQty,
          supplier: s.name,
          quotedPriceMinor: quoted && known ? quoted.priceMinor : null,
          unitPriceMicros: unitPrice?.amountMicros ?? null,
          landedUnitCostMicros:
            unitPrice && perUnit ? addPrecise(unitPrice, perUnit).amountMicros : null,
          leadTimeDays: leadDays(s.leadTime),
        });
      });
    });
  });
  return cells;
}

// ---------- rendering ----------

function requestLayout(spec: QuoteCaseSpec): {
  layout: PageLayout;
  quotes: { ref: string; date: string };
  lineQuotes: string[];
} {
  const ref = `RFQ-2026-${100 + (spec.seed % 900)}`;
  const quotes = { ref: `Request for quotation ${ref}`, date: `Date: ${dmy(REQUEST_DATE)}` };
  const lineQuotes = spec.lines.map(
    (l) => `${l.code} ${l.description} each ${l.tiers.join(" / ")}`,
  );
  const layout: PageLayout = (p) => {
    p.text(50, 40, "Buyer Industrial Distribution Ltd", { size: 14, bold: true });
    p.text(50, 70, quotes.ref, { size: 12 });
    p.text(400, 70, quotes.date, { size: 10 });
    p.text(50, 110, "Item code", { size: 9, bold: true });
    p.text(130, 110, "Description", { size: 9, bold: true });
    p.text(360, 110, "Unit", { size: 9, bold: true });
    p.text(420, 110, "Quantities", { size: 9, bold: true });
    spec.lines.forEach((l, i) => {
      const y = 130 + i * 16;
      p.text(50, y, l.code, { size: 9 });
      p.text(130, y, l.description, { size: 9 });
      p.text(360, y, "each", { size: 9 });
      p.text(420, y, l.tiers.join(" / "), { size: 9 });
    });
  };
  return { layout, quotes, lineQuotes };
}

interface QuoteDoc {
  bytes: Uint8Array;
  ext: string;
  contentType: string;
  scripted: unknown;
}

function quoteHeader(s: SupplierSpec, si: number, seed: number) {
  const valid = dmy(addDays(REQUEST_DATE, s.validDays));
  return {
    supplierName: s.name,
    quoteReference: `Q-${seed}-${si + 1}`,
    quoteDate: dmy(addDays(REQUEST_DATE, 1)),
    validUntil: valid,
    currency: s.hideCurrency ? null : s.currency,
    freight: s.freight || null,
    leadTime: s.leadTime,
    exclusions: s.exclusions ?? "Prices exclude VAT",
  };
}

async function renderQuote(
  spec: QuoteCaseSpec,
  s: SupplierSpec,
  si: number,
  lines: PricedLine[],
): Promise<QuoteDoc> {
  const h = quoteHeader(s, si, spec.seed);
  const labels = {
    quoteReference: `Quotation ${h.quoteReference}`,
    quoteDate: `Quote date: ${h.quoteDate}`,
    validUntil: `Valid until: ${h.validUntil}`,
    currency: `Currency: ${h.currency}`,
    freight: `Freight: ${h.freight}`,
    leadTime: `Lead time: ${h.leadTime}`,
    exclusions: `Exclusions: ${h.exclusions}`,
  };
  const lineText = (l: PricedLine) =>
    [l.code ?? "", l.description, String(l.qty), l.unit, l.price].filter(Boolean).join(" ");
  const loc = (
    _field: keyof typeof labels | "supplierName",
    value: string | null,
    extra: Record<string, unknown>,
  ) => (value === null ? { value: null, quote: null, page: null, row: null } : { value, ...extra });

  if (s.format === "xlsx") {
    const rows: string[][] = [
      [h.supplierName],
      [labels.quoteReference],
      [labels.quoteDate],
      [labels.validUntil],
    ];
    if (h.currency) rows.push([labels.currency]);
    if (h.freight) rows.push([labels.freight]);
    rows.push(
      [labels.leadTime],
      [labels.exclusions],
      ["Code", "Description", "Qty", "Unit", "Unit price"],
    );
    const first = rows.length + 1;
    for (const l of lines) rows.push([l.code ?? "", l.description, String(l.qty), l.unit, l.price]);
    const rowOf = (label: string) => rows.findIndex((r) => r[0] === label) + 1;
    const wb = xlsxUtils.book_new();
    xlsxUtils.book_append_sheet(wb, xlsxUtils.aoa_to_sheet(rows), "Quote");
    const sheetLoc = (label: string) => ({ quote: null, page: null, row: rowOf(label) });
    return {
      bytes: new Uint8Array(xlsxWrite(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer),
      ext: "xlsx",
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      scripted: {
        supplierName: loc("supplierName", h.supplierName, sheetLoc(h.supplierName)),
        quoteReference: loc("quoteReference", h.quoteReference, sheetLoc(labels.quoteReference)),
        quoteDate: loc("quoteDate", h.quoteDate, sheetLoc(labels.quoteDate)),
        validUntil: loc("validUntil", h.validUntil, sheetLoc(labels.validUntil)),
        currency: loc("currency", h.currency, h.currency ? sheetLoc(labels.currency) : {}),
        freight: loc("freight", h.freight, h.freight ? sheetLoc(labels.freight) : {}),
        leadTime: loc("leadTime", h.leadTime, sheetLoc(labels.leadTime)),
        exclusions: loc("exclusions", h.exclusions, sheetLoc(labels.exclusions)),
        lines: lines.map((l, i) => ({
          itemCode: l.code,
          description: l.description,
          quantity: String(l.qty),
          unit: l.unit,
          unitPrice: l.price,
          quote: null,
          page: null,
          row: first + i,
        })),
      },
    };
  }

  if (s.format === "text") {
    const body = [
      `From: sales@${h.supplierName.toLowerCase().replace(/[^a-z]+/g, "")}.example`,
      `Subject: RE: quote request`,
      "",
      "Good afternoon,",
      "",
      `Thank you for your enquiry. ${h.supplierName} is pleased to quote as follows.`,
      labels.quoteReference,
      labels.quoteDate,
      labels.validUntil,
      ...(h.currency ? [labels.currency] : []),
      "",
      ...lines.map((l) => lineText(l)),
      "",
      ...(h.freight ? [labels.freight] : []),
      labels.leadTime,
      labels.exclusions,
      "",
      "Kind regards,",
      "Sales team",
    ].join("\n");
    const textLoc = (quote: string) => ({ quote, page: null, row: null });
    return {
      bytes: new TextEncoder().encode(body),
      ext: "txt",
      contentType: "text/plain",
      scripted: {
        supplierName: loc(
          "supplierName",
          h.supplierName,
          textLoc(`${h.supplierName} is pleased to quote`),
        ),
        quoteReference: loc("quoteReference", h.quoteReference, textLoc(labels.quoteReference)),
        quoteDate: loc("quoteDate", h.quoteDate, textLoc(labels.quoteDate)),
        validUntil: loc("validUntil", h.validUntil, textLoc(labels.validUntil)),
        currency: loc("currency", h.currency, h.currency ? textLoc(labels.currency) : {}),
        freight: loc("freight", h.freight, h.freight ? textLoc(labels.freight) : {}),
        leadTime: loc("leadTime", h.leadTime, textLoc(labels.leadTime)),
        exclusions: loc("exclusions", h.exclusions, textLoc(labels.exclusions)),
        lines: lines.map((l) => ({
          itemCode: l.code,
          description: l.description,
          quantity: String(l.qty),
          unit: l.unit,
          unitPrice: l.price,
          quote: lineText(l),
          page: null,
          row: null,
        })),
      },
    };
  }

  // PDF (text or scanned)
  const layout: PageLayout = (p) => {
    p.text(50, 40, h.supplierName, { size: 14, bold: true });
    p.text(50, 62, labels.quoteReference, { size: 10 });
    p.text(330, 40, labels.quoteDate, { size: 9 });
    p.text(330, 54, labels.validUntil, { size: 9 });
    if (h.currency) p.text(330, 68, labels.currency, { size: 9 });
    p.text(50, 100, "Code", { size: 9, bold: true });
    p.text(120, 100, "Description", { size: 9, bold: true });
    p.text(330, 100, "Qty", { size: 9, bold: true });
    p.text(380, 100, "Unit", { size: 9, bold: true });
    p.text(545, 100, "Unit price", { size: 9, bold: true, align: "right" });
    lines.forEach((l, i) => {
      const y = 120 + i * 15;
      if (l.code) p.text(50, y, l.code, { size: 9 });
      p.text(120, y, l.description, { size: 9 });
      p.text(330, y, String(l.qty), { size: 9 });
      p.text(380, y, l.unit, { size: 9 });
      p.text(545, y, l.price, { size: 9, align: "right" });
    });
    const y = 140 + lines.length * 15;
    if (h.freight) p.text(50, y, labels.freight, { size: 9 });
    p.text(50, y + 14, labels.leadTime, { size: 9 });
    p.text(50, y + 28, labels.exclusions, { size: 9 });
  };
  const bytes =
    s.format === "scanned"
      ? await renderScannedPdf([layout], {
          scale: 1.6,
          skewDegrees: 0.5,
          noise: 0.002,
          seed: spec.seed + si,
        })
      : await renderTextPdf([layout]);
  const pdfLoc = (quote: string) => ({ quote, page: 1, row: null });
  return {
    bytes,
    ext: "pdf",
    contentType: "application/pdf",
    scripted: {
      supplierName: loc("supplierName", h.supplierName, pdfLoc(h.supplierName)),
      quoteReference: loc("quoteReference", h.quoteReference, pdfLoc(labels.quoteReference)),
      quoteDate: loc("quoteDate", h.quoteDate, pdfLoc(labels.quoteDate)),
      validUntil: loc("validUntil", h.validUntil, pdfLoc(labels.validUntil)),
      currency: loc("currency", h.currency, h.currency ? pdfLoc(labels.currency) : {}),
      freight: loc("freight", h.freight, h.freight ? pdfLoc(labels.freight) : {}),
      leadTime: loc("leadTime", h.leadTime, pdfLoc(labels.leadTime)),
      exclusions: loc("exclusions", h.exclusions, pdfLoc(labels.exclusions)),
      lines: lines.map((l) => ({
        itemCode: l.code,
        description: l.description,
        quantity: String(l.qty),
        unit: l.unit,
        unitPrice: l.price,
        quote: lineText(l),
        page: 1,
        row: null,
      })),
    },
  };
}

export async function generateQuoteCase(spec: QuoteCaseSpec): Promise<GeneratedQuoteCase> {
  const prices = buildPrices(spec);
  const req = requestLayout(spec);
  const requestBytes = await renderTextPdf([req.layout]);
  const scripted: Record<string, unknown> = {
    [`request-${spec.id}.pdf`]: {
      requestReference: {
        value: req.quotes.ref.replace("Request for quotation ", ""),
        quote: req.quotes.ref,
        page: 1,
        row: null,
      },
      requestDate: { value: dmy(REQUEST_DATE), quote: req.quotes.date, page: 1, row: null },
      lines: spec.lines.map((l, i) => ({
        itemCode: l.code,
        description: l.description,
        unit: "each",
        quantities: l.tiers.join(" / "),
        quote: req.lineQuotes[i],
        page: 1,
        row: null,
      })),
    },
  };
  const quotes: GeneratedQuoteCase["quotes"] = [];
  for (const [si, s] of spec.suppliers.entries()) {
    const doc = await renderQuote(spec, s, si, prices[si] ?? []);
    const filename = `quote-${si + 1}-${s.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.${doc.ext}`;
    quotes.push({ filename, bytes: doc.bytes, contentType: doc.contentType });
    const answer = doc.scripted as { lines: { unitPrice: string; quote: string | null }[] };
    for (const err of spec.modelErrors ?? []) {
      if (err.supplier !== si) continue;
      const line = answer.lines[err.line];
      if (!line) continue;
      const bumped = line.unitPrice.replace(/\d(?=\D*$)/, (d) => String((Number(d) + 4) % 10));
      if (line.quote) line.quote = line.quote.replace(line.unitPrice, bumped);
      line.unitPrice = bumped;
    }
    scripted[filename] = answer;
  }
  const rates = `Currency,Rate\n${Object.entries(RATES)
    .filter(([c]) => c !== "NGN")
    .map(([c, r]) => `${c},${r}`)
    .join("\n")}\n`;
  const units = "Unit,Base unit,Factor\ndozen,each,12\ngross,each,144\n";
  return {
    spec,
    request: {
      filename: `request-${spec.id}.pdf`,
      bytes: requestBytes,
      contentType: "application/pdf",
    },
    quotes,
    rates: new TextEncoder().encode(rates),
    units: new TextEncoder().encode(units),
    expected: {
      baseCurrency: "NGN",
      cells: expectedCells(spec, prices),
      summary: { suppliers: spec.suppliers.length, lines: spec.lines.length },
    },
    meta: { tags: spec.tags ?? [], settings: { currency: "NGN", dateOrder: "dmy" } },
    scripted,
  };
}
