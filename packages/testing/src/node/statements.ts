import { utils as xlsxUtils, write as xlsxWrite } from "xlsx";
import { type PageLayout, renderScannedPdf, renderTextPdf, seededRandom } from "./paint";

/**
 * Synthetic supplier statements and payables ledgers with planted discrepancies and a known
 * answer. Everything is derived from a seed, so cases are reproducible.
 */

export type StatementLayout =
  | "classic"
  | "single-amount"
  | "running-balance"
  | "scanned"
  | "xlsx"
  | "csv";
export type DateStyle = "dmy" | "iso" | "long";
export type DocType = "invoice" | "credit_note" | "payment";

export type Discrepancy =
  | { kind: "missing_in_ledger" }
  | { kind: "missing_on_statement" }
  | { kind: "amount_mismatch"; deltaMinor?: number }
  | { kind: "duplicate_invoice"; where: "ledger" | "statement" }
  | { kind: "unposted_credit" }
  | { kind: "payment_not_shown" };

/** Imperfections in the scripted model answer, to exercise verification and flags. */
export type ModelError =
  | { kind: "fabricated_amount"; line: number }
  | { kind: "wrong_amount_real_quote"; line: number }
  | { kind: "drop_line"; line: number }
  | { kind: "abstain_amount"; line: number };

export interface StatementCaseSpec {
  id: string;
  seed: number;
  layout: StatementLayout;
  currency: "NGN" | "USD" | "GBP";
  supplier: string;
  dateStyle: DateStyle;
  plant: Discrepancy[];
  modelErrors?: ModelError[];
  tags?: string[];
  /** Number of in-period invoices before planting (default 8). */
  invoices?: number;
}

export interface Txn {
  type: DocType;
  reference: string;
  date: string; // ISO
  amountMinor: number; // positive
  description: string;
}

export interface ExpectedItem {
  kind: string;
  key: string;
  reference: string;
  statementAmountMinor: number | null;
  ledgerAmountMinor: number | null;
  differenceMinor: number;
}

export interface ExpectedAnswer {
  currency: string;
  summary: {
    supplierName: string;
    statementDate: string;
    statementBalanceMinor: number;
    ledgerBalanceMinor: number;
    differenceMinor: number;
  };
  items: ExpectedItem[];
}

export interface GeneratedStatementCase {
  spec: StatementCaseSpec;
  statement: { filename: string; bytes: Uint8Array; contentType: string };
  ledgerCsv: Uint8Array;
  expected: ExpectedAnswer;
  meta: {
    tags: string[];
    layout: StatementLayout;
    supplier: string;
    settings: { currency: string; dateOrder: "dmy" };
  };
  /** What a perfect (or deliberately imperfect) model returns for the statement. */
  scriptedExtraction: unknown;
}

const PERIOD = { start: "2026-10-01", end: "2026-10-31" };
const ITEMS = [
  "Hex bolts M8",
  "Cable ties 300mm",
  "Safety gloves (L)",
  "PVC conduit 20mm",
  "Bearings 6204",
  "Hydraulic oil 20L",
  "Welding rods 3.2mm",
  "Steel brackets",
  "Drill bits HSS set",
  "LED floodlight 50W",
];
const OTHER_SUPPLIERS = ["Delta Cables Ltd", "Harbour Packaging Co", "Sunrise Office Supplies"];

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatDate(iso: string, style: DateStyle): string {
  const [y, m, d] = iso.split("-");
  if (style === "iso") return iso;
  if (style === "long") return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
  return `${d}/${m}/${y}`;
}

export function formatAmount(minor: number): string {
  const abs = Math.abs(minor);
  const int = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${int}.${pad(abs % 100)}`;
}

function signed(t: Txn): number {
  return t.type === "invoice" ? t.amountMinor : -t.amountMinor;
}

function amountRange(currency: string): [number, number] {
  return currency === "NGN" ? [15_000_000, 250_000_000] : [10_000, 900_000];
}

function day(n: number): string {
  return `2026-10-${pad(n)}`;
}

/** Builds the true history, then the supplier's statement and the client's ledger views. */
export function buildStatementData(spec: StatementCaseSpec) {
  const rand = seededRandom(spec.seed);
  const [lo, hi] = amountRange(spec.currency);
  const amount = () => Math.round((lo + rand() * (hi - lo)) / 100) * 100 + Math.floor(rand() * 100);
  const prefix = spec.supplier.split(/\s+/)[0]?.slice(0, 3).toUpperCase() ?? "INV";
  let invNo = 1000 + Math.floor(rand() * 8000);
  let cnNo = 100 + Math.floor(rand() * 800);
  let payNo = 5000 + Math.floor(rand() * 4000);
  const nextInv = () => `${prefix}-INV-${invNo++}`;
  const nextCn = () => `${prefix}-CN-${cnNo++}`;
  const nextPay = () => `PMT-${payNo++}`;
  const desc = () => ITEMS[Math.floor(rand() * ITEMS.length)] ?? "Goods";

  // Prior period: two invoices, one paid → opening balance is the unpaid one.
  const priorPaidAmt = amount();
  const prior: Txn[] = [
    {
      type: "invoice",
      reference: nextInv(),
      date: "2026-09-08",
      amountMinor: priorPaidAmt,
      description: desc(),
    },
    {
      type: "invoice",
      reference: nextInv(),
      date: "2026-09-22",
      amountMinor: amount(),
      description: desc(),
    },
    {
      type: "payment",
      reference: nextPay(),
      date: "2026-09-28",
      amountMinor: priorPaidAmt,
      description: "Payment received - thank you",
    },
  ];

  const period: Txn[] = [];
  const nInv = spec.invoices ?? 8;
  const days = Array.from(
    { length: nInv },
    (_, i) => 2 + Math.floor((i * 27) / nInv) + Math.floor(rand() * 2),
  );
  for (const d of days)
    period.push({
      type: "invoice",
      reference: nextInv(),
      date: day(d),
      amountMinor: amount(),
      description: desc(),
    });
  period.push({
    type: "credit_note",
    reference: nextCn(),
    date: day(12),
    amountMinor: Math.round(amount() / 10),
    description: "Credit - returned goods",
  });
  period.push({
    type: "payment",
    reference: nextPay(),
    date: day(20),
    amountMinor: prior[1]?.amountMinor ?? 0,
    description: "Payment received - thank you",
  });
  period.sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference));

  const statementLines: Txn[] = period.map((t) => ({ ...t }));
  const ledgerRows: (Txn & { supplier: string; status: string })[] = [...prior, ...period].map(
    (t) => ({
      ...t,
      supplier: spec.supplier,
      status: t.type === "invoice" ? "Open" : "Posted",
    }),
  );
  const items: ExpectedItem[] = [];
  const key = (kind: string, ref: string) =>
    `${kind}:${ref.replace(/[^A-Za-z0-9]/g, "").toUpperCase()}`;
  const invoicesInPeriod = () => statementLines.filter((t) => t.type === "invoice");
  const used = new Set<string>();
  const pick = () => {
    const candidates = invoicesInPeriod().filter((t) => !used.has(t.reference));
    const t = candidates[Math.floor(rand() * candidates.length)];
    if (!t) throw new Error("not enough invoices to plant discrepancies");
    used.add(t.reference);
    return t;
  };

  for (const d of spec.plant) {
    switch (d.kind) {
      case "missing_in_ledger": {
        const t = pick();
        const idx = ledgerRows.findIndex((r) => r.reference === t.reference);
        ledgerRows.splice(idx, 1);
        items.push({
          kind: d.kind,
          key: key(d.kind, t.reference),
          reference: t.reference,
          statementAmountMinor: t.amountMinor,
          ledgerAmountMinor: null,
          differenceMinor: t.amountMinor,
        });
        break;
      }
      case "missing_on_statement": {
        const t: Txn = {
          type: "invoice",
          reference: nextInv(),
          date: day(29),
          amountMinor: amount(),
          description: desc(),
        };
        ledgerRows.push({ ...t, supplier: spec.supplier, status: "Open" });
        items.push({
          kind: d.kind,
          key: key(d.kind, t.reference),
          reference: t.reference,
          statementAmountMinor: null,
          ledgerAmountMinor: t.amountMinor,
          differenceMinor: -t.amountMinor,
        });
        break;
      }
      case "amount_mismatch": {
        const t = pick();
        const row = ledgerRows.find((r) => r.reference === t.reference);
        if (!row) throw new Error("ledger row missing");
        const delta = d.deltaMinor ?? (spec.currency === "NGN" ? 1_000_000 : 5_000);
        row.amountMinor = t.amountMinor - delta;
        items.push({
          kind: d.kind,
          key: key(d.kind, t.reference),
          reference: t.reference,
          statementAmountMinor: t.amountMinor,
          ledgerAmountMinor: row.amountMinor,
          differenceMinor: delta,
        });
        break;
      }
      case "duplicate_invoice": {
        const t = pick();
        if (d.where === "ledger") {
          const row = ledgerRows.find((r) => r.reference === t.reference);
          if (!row) throw new Error("ledger row missing");
          ledgerRows.push({ ...row, date: day(Math.min(30, Number(t.date.slice(8)) + 3)) });
          items.push({
            kind: d.kind,
            key: key(d.kind, t.reference),
            reference: t.reference,
            statementAmountMinor: t.amountMinor,
            ledgerAmountMinor: t.amountMinor,
            differenceMinor: -t.amountMinor,
          });
        } else {
          const idx = statementLines.findIndex((s) => s.reference === t.reference);
          statementLines.splice(idx + 1, 0, { ...t });
          items.push({
            kind: d.kind,
            key: key(d.kind, t.reference),
            reference: t.reference,
            statementAmountMinor: t.amountMinor,
            ledgerAmountMinor: t.amountMinor,
            differenceMinor: t.amountMinor,
          });
        }
        break;
      }
      case "unposted_credit": {
        const t: Txn = {
          type: "credit_note",
          reference: nextCn(),
          date: day(25),
          amountMinor: Math.round(amount() / 8),
          description: "Credit - price adjustment",
        };
        statementLines.push(t);
        items.push({
          kind: d.kind,
          key: key(d.kind, t.reference),
          reference: t.reference,
          statementAmountMinor: -t.amountMinor,
          ledgerAmountMinor: null,
          differenceMinor: -t.amountMinor,
        });
        break;
      }
      case "payment_not_shown": {
        const t: Txn = {
          type: "payment",
          reference: nextPay(),
          date: day(30),
          amountMinor: Math.round(amount() / 2),
          description: "Payment",
        };
        ledgerRows.push({ ...t, supplier: spec.supplier, status: "Posted" });
        items.push({
          kind: d.kind,
          key: key(d.kind, t.reference),
          reference: t.reference,
          statementAmountMinor: null,
          ledgerAmountMinor: -t.amountMinor,
          differenceMinor: t.amountMinor,
        });
        break;
      }
    }
  }
  statementLines.sort((a, b) => a.date.localeCompare(b.date));

  // Noise: other suppliers' rows in the same ledger export.
  for (const other of OTHER_SUPPLIERS) {
    const op = other.split(/\s+/)[0]?.slice(0, 3).toUpperCase() ?? "OTH";
    for (let i = 0; i < 3; i++) {
      ledgerRows.push({
        type: "invoice",
        reference: `${op}-${7000 + i}`,
        date: day(3 + i * 7),
        amountMinor: amount(),
        description: desc(),
        supplier: other,
        status: "Open",
      });
    }
  }

  const opening = prior.reduce((s, t) => s + signed(t), 0);
  const closing = opening + statementLines.reduce((s, t) => s + signed(t), 0);
  const ledgerBalance = ledgerRows
    .filter((r) => r.supplier === spec.supplier && r.date <= PERIOD.end)
    .reduce((s, r) => s + signed(r), 0);
  const explained = items.reduce((s, i) => s + i.differenceMinor, 0);
  if (closing - ledgerBalance !== explained) {
    throw new Error(
      `generator invariant broken for ${spec.id}: ${closing - ledgerBalance} vs ${explained}`,
    );
  }
  return { opening, closing, ledgerBalance, statementLines, ledgerRows, items };
}

// ---------- rendering ----------

interface PrintedLine {
  cells: string[];
  /** Exact text the model should quote for this line (cells joined by spaces). */
  quote: string;
  page: number;
  row?: number;
  date: string;
  reference: string;
  description: string;
  type: DocType;
  amount: string;
}

interface Printed {
  header: {
    supplierName: string;
    statementDate: string;
    currency: string;
    periodStart: string;
    opening: string;
    closing: string;
  };
  quotes: {
    supplierName: string;
    statementDate: string;
    currency: string;
    periodStart: string;
    opening: string;
    closing: string;
  };
  pages: {
    supplierName: number;
    statementDate: number;
    currency: number;
    periodStart: number;
    opening: number;
    closing: number;
  };
  lines: PrintedLine[];
}

const LINES_PER_PAGE = 22;

function amountCell(layout: StatementLayout, t: Txn): { amount: string; cells: string[] } {
  const a = formatAmount(t.amountMinor);
  if (layout === "classic" || layout === "scanned") {
    return t.type === "invoice" ? { amount: a, cells: [a, ""] } : { amount: a, cells: ["", a] };
  }
  if (layout === "single-amount") {
    const shown = t.type === "invoice" ? a : t.type === "credit_note" ? `${a} CR` : `-${a}`;
    return { amount: shown, cells: [shown] };
  }
  const shown = t.type === "invoice" ? a : `(${a})`;
  return { amount: shown, cells: [shown] };
}

function typeLabel(t: DocType): string {
  return t === "invoice" ? "Invoice" : t === "credit_note" ? "Credit Note" : "Payment";
}

async function renderStatement(
  spec: StatementCaseSpec,
  data: ReturnType<typeof buildStatementData>,
) {
  const fmtDate = (iso: string) => formatDate(iso, spec.dateStyle);
  const header = {
    supplierName: spec.supplier,
    statementDate: fmtDate(PERIOD.end),
    currency: spec.currency,
    periodStart: fmtDate(PERIOD.start),
    opening: formatAmount(data.opening),
    closing: formatAmount(data.closing),
  };
  const printed: Printed = {
    header,
    quotes: {
      supplierName: spec.supplier,
      statementDate: `Statement date: ${header.statementDate}`,
      currency: `All amounts in ${spec.currency}`,
      periodStart: `Period from: ${header.periodStart}`,
      opening: `Opening balance ${header.opening}`,
      closing: `Closing balance ${header.closing}`,
    },
    pages: {
      supplierName: 1,
      statementDate: 1,
      currency: 1,
      periodStart: 1,
      opening: 1,
      closing: 1,
    },
    lines: [],
  };

  let running = data.opening;
  const lineCells = data.statementLines.map((t) => {
    running += signed(t);
    const { amount, cells } = amountCell(spec.layout, t);
    const base =
      spec.layout === "single-amount"
        ? [fmtDate(t.date), t.reference, typeLabel(t.type), ...cells]
        : spec.layout === "running-balance"
          ? [fmtDate(t.date), t.reference, t.description, ...cells, formatAmount(running)]
          : [fmtDate(t.date), t.reference, t.description, ...cells];
    return { t, amount, cells: base };
  });

  if (spec.layout === "xlsx" || spec.layout === "csv") {
    const rows: string[][] = [
      [`Statement of account - ${spec.supplier}`],
      [`Statement date: ${header.statementDate}`],
      [`All amounts in ${spec.currency}`],
      [`Period from: ${header.periodStart}`],
      [`Opening balance ${header.opening}`],
      ["Date", "Reference", "Description", "Type", "Amount"],
    ];
    const firstLineRow = rows.length + 1;
    data.statementLines.forEach((t, i) => {
      const shown =
        t.type === "invoice" ? formatAmount(t.amountMinor) : `-${formatAmount(t.amountMinor)}`;
      rows.push([fmtDate(t.date), t.reference, t.description, typeLabel(t.type), shown]);
      printed.lines.push({
        cells: rows.at(-1) ?? [],
        quote: "",
        page: 1,
        row: firstLineRow + i,
        date: fmtDate(t.date),
        reference: t.reference,
        description: t.description,
        type: t.type,
        amount: shown,
      });
    });
    rows.push([`Closing balance ${header.closing}`]);
    const rowOf: Record<keyof Printed["quotes"], number> = {
      supplierName: 1,
      statementDate: 2,
      currency: 3,
      periodStart: 4,
      opening: 5,
      closing: rows.length,
    };
    printed.pages = rowOf;
    let bytes: Uint8Array;
    if (spec.layout === "csv") {
      const csv = rows
        .map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(","))
        .join("\n");
      bytes = new TextEncoder().encode(`${csv}\n`);
    } else {
      const wb = xlsxUtils.book_new();
      xlsxUtils.book_append_sheet(wb, xlsxUtils.aoa_to_sheet(rows), "Statement");
      bytes = new Uint8Array(xlsxWrite(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
    }
    return { printed, bytes };
  }

  const headers =
    spec.layout === "single-amount"
      ? [
          ["Date", 50],
          ["Document", 130],
          ["Type", 260],
          ["Amount", 545],
        ]
      : spec.layout === "running-balance"
        ? [
            ["Date", 50],
            ["Reference", 120],
            ["Details", 230],
            ["Amount", 455],
            ["Balance", 545],
          ]
        : [
            ["Date", 50],
            ["Reference", 120],
            ["Description", 230],
            ["Debit", 455],
            ["Credit", 545],
          ];
  const rightAligned = new Set(["Amount", "Balance", "Debit", "Credit"]);

  const chunks: (typeof lineCells)[] = [];
  for (let i = 0; i < lineCells.length; i += LINES_PER_PAGE)
    chunks.push(lineCells.slice(i, i + LINES_PER_PAGE));
  const pages: PageLayout[] = chunks.map((chunk, pageIndex) => (p) => {
    const pageNo = pageIndex + 1;
    if (pageNo === 1) {
      p.text(50, 40, spec.supplier, { size: 15, bold: true });
      p.text(50, 60, "Statement of account", { size: 10 });
      p.text(330, 40, printed.quotes.statementDate, { size: 10 });
      p.text(330, 56, printed.quotes.periodStart, { size: 10 });
      p.text(330, 72, printed.quotes.currency, { size: 10 });
      p.text(50, 100, printed.quotes.opening, { size: 10, bold: true });
    } else {
      p.text(50, 40, `${spec.supplier} - statement continued`, { size: 10 });
    }
    const top = pageNo === 1 ? 130 : 70;
    for (const [label, x] of headers) {
      p.text(x as number, top, label as string, {
        size: 9,
        bold: true,
        align: rightAligned.has(label as string) ? "right" : "left",
      });
    }
    p.line(50, top + 14, 545, top + 14);
    chunk.forEach((lc, i) => {
      const y = top + 22 + i * 16;
      lc.cells.forEach((cell, c) => {
        if (!cell) return;
        const [label, x] = headers[c] ?? ["", 50];
        p.text(x as number, y, cell, {
          size: 9,
          align: rightAligned.has(label as string) ? "right" : "left",
        });
      });
      printed.lines.push({
        cells: lc.cells,
        quote: lc.cells.filter(Boolean).join(" "),
        page: pageNo,
        date: fmtDate(lc.t.date),
        reference: lc.t.reference,
        description: lc.t.description,
        type: lc.t.type,
        amount: lc.amount,
      });
    });
    if (pageNo === chunks.length) {
      const y = top + 30 + chunk.length * 16;
      p.line(50, y, 545, y);
      p.text(330, y + 10, printed.quotes.closing, { size: 10, bold: true });
      printed.pages.closing = pageNo;
    }
  });
  // Layout functions push lines as they draw; render once to fill `printed`, then reuse.
  const bytes =
    spec.layout === "scanned"
      ? await renderScannedPdf(pages, {
          scale: 1.6,
          skewDegrees: 0.6,
          noise: 0.002,
          seed: spec.seed,
        })
      : await renderTextPdf(pages);
  return { printed, bytes };
}

function scriptedFrom(spec: StatementCaseSpec, printed: Printed): unknown {
  const isSheet = spec.layout === "xlsx" || spec.layout === "csv";
  const loc = (field: keyof Printed["quotes"]) =>
    isSheet
      ? { quote: null, page: null, row: printed.pages[field] }
      : { quote: printed.quotes[field], page: printed.pages[field], row: null };
  let lines = printed.lines.map((l) => ({
    date: l.date,
    reference: l.reference,
    description: l.description,
    type: l.type,
    amount: l.amount,
    quote: isSheet ? null : l.quote,
    page: isSheet ? null : l.page,
    row: isSheet ? (l.row ?? null) : null,
  }));
  for (const err of spec.modelErrors ?? []) {
    const line = lines[err.line];
    if (!line) continue;
    if (err.kind === "fabricated_amount") {
      const bumped = line.amount.replace(/\d(?=[^\d]*$)/, (d) => String((Number(d) + 3) % 10));
      line.quote = line.quote ? line.quote.replace(line.amount, bumped) : null;
      line.amount = bumped;
    } else if (err.kind === "wrong_amount_real_quote") {
      line.amount = line.amount.replace(/^(\d)/, (d) => String((Number(d) % 9) + 1));
    } else if (err.kind === "abstain_amount") {
      line.amount = null as unknown as string;
      (line as { note?: string }).note = "amount illegible";
    }
  }
  const drops = new Set(
    (spec.modelErrors ?? []).filter((e) => e.kind === "drop_line").map((e) => e.line),
  );
  lines = lines.filter((_, i) => !drops.has(i));
  return {
    supplierName: { value: printed.header.supplierName, ...loc("supplierName") },
    statementDate: { value: printed.header.statementDate, ...loc("statementDate") },
    periodStart: { value: printed.header.periodStart, ...loc("periodStart") },
    currency: { value: printed.header.currency, ...loc("currency") },
    openingBalance: { value: printed.header.opening, ...loc("opening") },
    closingBalance: { value: printed.header.closing, ...loc("closing") },
    lines,
  };
}

function ledgerCsv(rows: ReturnType<typeof buildStatementData>["ledgerRows"]): Uint8Array {
  const header = "Supplier,Document Number,Document Date,Document Type,Amount,Status";
  const body = rows
    .slice()
    .sort((a, b) => a.supplier.localeCompare(b.supplier) || a.date.localeCompare(b.date))
    .map((r) =>
      [
        r.supplier,
        r.reference,
        r.date,
        typeLabel(r.type),
        `"${formatAmount(r.amountMinor)}"`,
        r.status,
      ].join(","),
    );
  return new TextEncoder().encode(`${[header, ...body].join("\n")}\n`);
}

const EXT: Record<StatementLayout, [string, string]> = {
  classic: ["pdf", "application/pdf"],
  "single-amount": ["pdf", "application/pdf"],
  "running-balance": ["pdf", "application/pdf"],
  scanned: ["pdf", "application/pdf"],
  xlsx: ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  csv: ["csv", "text/csv"],
};

export async function generateStatementCase(
  spec: StatementCaseSpec,
): Promise<GeneratedStatementCase> {
  const data = buildStatementData(spec);
  const { printed, bytes } = await renderStatement(spec, data);
  const [ext, contentType] = EXT[spec.layout];
  return {
    spec,
    statement: { filename: `statement-${spec.id}.${ext}`, bytes, contentType },
    ledgerCsv: ledgerCsv(data.ledgerRows),
    expected: {
      currency: spec.currency,
      summary: {
        supplierName: spec.supplier,
        statementDate: PERIOD.end,
        statementBalanceMinor: data.closing,
        ledgerBalanceMinor: data.ledgerBalance,
        differenceMinor: data.closing - data.ledgerBalance,
      },
      items: data.items,
    },
    meta: {
      tags: spec.tags ?? [],
      layout: spec.layout,
      supplier: spec.supplier,
      settings: { currency: spec.currency, dateOrder: "dmy" },
    },
    scriptedExtraction: scriptedFrom(spec, printed),
  };
}
