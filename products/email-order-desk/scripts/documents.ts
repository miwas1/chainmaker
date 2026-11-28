/**
 * Synthetic order emails and attachments for the replay set, with what the order desk keyed
 * for each line (the ground truth) and what the scripted model reads from each document.
 */
import { normalizeKey } from "@kit/core";
import { type PageLayout, renderScannedPdf, renderTextPdf } from "@kit/testing/node";
import { utils as xlsxUtils, write as xlsxWrite } from "xlsx";
import type { AliasRow, CatalogRow, CustomerRow } from "../schemas";

export const CATALOG: CatalogRow[] = [
  { sku: "CT-300-BK", description: "Cable tie 300 x 4.8mm black", unit: "box", packSize: 100 },
  { sku: "CT-200-NT", description: "Cable tie 200 x 2.5mm natural", unit: "box", packSize: 100 },
  { sku: "GL-M20", description: "Cable gland M20 nylon IP68", unit: "pack", packSize: 10 },
  { sku: "MCB-16C", description: "MCB 16A type C single pole", unit: "each", packSize: 1 },
  { sku: "MCB-32C", description: "MCB 32A type C single pole", unit: "each", packSize: 1 },
  { sku: "RCD-40-30", description: "RCD 40A 30mA double pole", unit: "each", packSize: 1 },
  {
    sku: "TE-25-100",
    description: "Twin and earth cable 2.5mm2 grey",
    unit: "roll",
    packSize: 100,
  },
  {
    sku: "TE-15-100",
    description: "Twin and earth cable 1.5mm2 grey",
    unit: "roll",
    packSize: 100,
  },
  { sku: "SY-075-3C", description: "SY control cable 0.75mm2 3 core", unit: "m", packSize: 1 },
  { sku: "CND-20", description: "PVC conduit 20mm x 3m white", unit: "each", packSize: 1 },
  { sku: "CND-25", description: "PVC conduit 25mm x 3m white", unit: "each", packSize: 1 },
  { sku: "LUG-16-M8", description: "Copper tube lug 16mm2 M8", unit: "pack", packSize: 50 },
  { sku: "LUG-35-M10", description: "Copper tube lug 35mm2 M10", unit: "pack", packSize: 25 },
  { sku: "TAPE-19-BK", description: "PVC insulation tape 19mm black", unit: "pack", packSize: 10 },
  { sku: "GLV-NIT-L", description: "Nitrile gloves large", unit: "box", packSize: 100 },
  { sku: "GLV-NIT-M", description: "Nitrile gloves medium", unit: "box", packSize: 100 },
  { sku: "SKT-2G-WH", description: "Twin switched socket 13A white", unit: "each", packSize: 1 },
  { sku: "SW-1G-2W", description: "Light switch 1 gang 2 way white", unit: "each", packSize: 1 },
  { sku: "BB-25-1G", description: "Metal back box 25mm 1 gang", unit: "each", packSize: 1 },
  { sku: "PNL-LED-36", description: "LED panel 600x600 36W 4000K", unit: "carton", packSize: 4 },
  { sku: "GU10-5W-WW", description: "GU10 LED lamp 5W warm white", unit: "pack", packSize: 10 },
  { sku: "WAGO-3", description: "Lever connector 3 way", unit: "box", packSize: 50 },
  { sku: "DB-12W", description: "Consumer unit 12 way metal", unit: "each", packSize: 1 },
  { sku: "ER-12-CB", description: "Earth rod 1.2m copper bonded", unit: "each", packSize: 1 },
];

export const CUSTOMERS: CustomerRow[] = [
  { account: "C1001", name: "Brightline Electrical Ltd", emails: "@brightline-elec.example" },
  {
    account: "C1002",
    name: "Northgate Facilities Management",
    emails: "purchasing@northgate-fm.example",
  },
  { account: "C1003", name: "Kelvin & Sons Contractors", emails: "@kelvinsons.example" },
  { account: "C1004", name: "Apex Build Services Ltd", emails: "@apexbuild.example" },
  { account: "C1005", name: "Harbour Maintenance Co", emails: "orders@harbourmaint.example" },
];

export const ALIASES: AliasRow[] = [
  { customer: "C1001", partNumber: "BL-CT300", sku: "CT-300-BK" },
  { customer: "C1001", partNumber: "BL-CT200", sku: "CT-200-NT" },
  { customer: "C1001", partNumber: "BL-MCB16", sku: "MCB-16C" },
  { customer: "C1001", partNumber: "BL-MCB32", sku: "MCB-32C" },
  { customer: "C1001", partNumber: "BL-TE25", sku: "TE-25-100" },
  { customer: "C1001", partNumber: "BL-GLOVE-L", sku: "GLV-NIT-L" },
  { customer: "C1001", partNumber: "BL-WAGO3", sku: "WAGO-3" },
  { customer: "C1002", partNumber: "NG/40211", sku: "GU10-5W-WW" },
  { customer: "C1002", partNumber: "NG/40212", sku: "PNL-LED-36" },
  { customer: "C1002", partNumber: "NG/30100", sku: "SKT-2G-WH" },
  { customer: "C1002", partNumber: "NG/30101", sku: "SW-1G-2W" },
  { customer: "C1002", partNumber: "NG/50005", sku: "TAPE-19-BK" },
  { customer: "C1003", partNumber: "K-1016", sku: "LUG-16-M8" },
  { customer: "C1003", partNumber: "K-1035", sku: "LUG-35-M10" },
  { customer: "C1003", partNumber: "K-2020", sku: "CND-20" },
  { customer: "C1003", partNumber: "K-2025", sku: "CND-25" },
  { customer: "C1003", partNumber: "K-3001", sku: "GL-M20" },
  { customer: "C1003", partNumber: "K-4001", sku: "RCD-40-30" },
  { customer: "C1005", partNumber: "H-ROD", sku: "ER-12-CB" },
  { customer: "C1005", partNumber: "H-DB12", sku: "DB-12W" },
];

/** How customers tend to describe things (alias and new part numbers). */
const THEIR_WORDS: Record<string, string> = {
  "CT-300-BK": "300mm black cable ties",
  "CT-200-NT": "200mm natural cable ties",
  "GL-M20": "M20 nylon glands",
  "MCB-16C": "16A type C MCB",
  "MCB-32C": "32A type C MCB",
  "RCD-40-30": "40A 30mA RCD 2 pole",
  "TE-25-100": "Twin and earth 2.5mm grey",
  "TE-15-100": "Twin and earth 1.5mm grey",
  "SY-075-3C": "SY cable 0.75mm 3 core",
  "CND-20": "20mm white conduit 3m",
  "CND-25": "25mm white conduit 3m",
  "LUG-16-M8": "16mm2 M8 tube lugs",
  "LUG-35-M10": "35mm2 M10 tube lugs",
  "TAPE-19-BK": "Black PVC tape 19mm",
  "GLV-NIT-L": "Nitrile gloves L",
  "GLV-NIT-M": "Nitrile gloves M",
  "SKT-2G-WH": "Double socket switched white",
  "SW-1G-2W": "1G 2W switch white",
  "PNL-LED-36": "LED panel 600 x 600 36 watt",
  "GU10-5W-WW": "GU10 5W warm white lamps",
  "WAGO-3": "3 way lever connectors",
  "DB-12W": "12 way metal consumer unit",
  "ER-12-CB": "1.2m copper bonded earth rod",
};

export interface Keyed {
  quantity: number | null;
  unit: string | null;
}

export interface OrderLineSpec {
  /** The SKU the desk keyed; null when the item is not stocked. */
  sku: string | null;
  /** How the customer wrote the part: our SKU, their known alias, a new part number of theirs, or none. */
  part: "sku" | "alias" | "new" | "none";
  partNumber?: string;
  description?: string;
  qty: string;
  unit: string | null;
  keyed: Keyed;
  /** Scripted answer to the description match (for "new" and "none" parts). */
  match?: "high" | "low" | "abstain" | { wrong: string };
  /** The scripted model misreads this line. */
  modelError?: { quantity?: string; unit?: string };
  /** The same line is repeated in the email body (body plus attachment). */
  repeatInBody?: boolean;
  /** A repeat the desk did not key (the customer listed it twice). */
  notKeyed?: boolean;
}

export type OrderFormat = "email" | "email+pdf" | "email+xlsx" | "email+csv" | "email+scan" | "pdf";

export interface OrderCaseSpec {
  id: string;
  tags: string[];
  customer: string | null;
  /** Printed customer name (defaults to the customer list name). */
  customerName?: string;
  sender: { name: string; address: string } | null;
  format: OrderFormat;
  bodyStyle?: "list" | "table" | "prose";
  printAccount?: boolean;
  po: string;
  requestedDate: string;
  dateOrder?: "dmy" | null;
  lines: OrderLineSpec[];
}

const k = (quantity: number | null, unit: string | null): Keyed => ({ quantity, unit });

function printedPart(spec: OrderCaseSpec, line: OrderLineSpec): string | null {
  if (line.partNumber !== undefined) return line.partNumber;
  if (line.part === "sku") return line.sku;
  if (line.part === "alias") {
    const alias = ALIASES.find((a) => a.customer === spec.customer && a.sku === line.sku);
    if (!alias) throw new Error(`${spec.id}: no alias for ${line.sku}`);
    return alias.partNumber;
  }
  if (line.part === "none") return null;
  throw new Error(`${spec.id}: new part numbers need partNumber`);
}

function printedDescription(line: OrderLineSpec): string {
  if (line.description) return line.description;
  if (line.part === "sku") return CATALOG.find((c) => c.sku === line.sku)?.description ?? "";
  return THEIR_WORDS[line.sku ?? ""] ?? "";
}

interface Printed {
  part: string | null;
  description: string;
  qty: string;
  unit: string | null;
  spec: OrderLineSpec;
}

const listLine = (p: Printed) =>
  `- ${[p.part, p.description].filter(Boolean).join(" ")} - ${p.qty}${p.unit ? ` ${p.unit}` : ""}`;
const tableLine = (p: Printed) => `${p.part ?? ""} | ${p.description} | ${p.qty} | ${p.unit ?? ""}`;
const proseLine = (p: Printed) =>
  `Please send ${p.qty}${p.unit ? ` ${p.unit}` : ""} of ${p.description}${p.part ? ` (our ref ${p.part})` : ""}.`;

const loc = (
  value: string | null,
  quote: string | null,
  page: number | null = null,
  row: number | null = null,
) =>
  value === null
    ? { value: null, quote: null, page: null, row: null }
    : { value, quote, page, row };

const lineAnswer = (p: Printed, quote: string | null, page: number | null, row: number | null) => ({
  partNumber: p.part,
  description: p.description,
  quantity: p.spec.modelError?.quantity ?? p.qty,
  unit: p.spec.modelError?.unit ?? p.unit,
  requestedDate: null,
  quote,
  page,
  row,
});

export interface GeneratedDoc {
  filename: string;
  bytes: Uint8Array;
  contentType: string;
  scripted: unknown;
}

export interface GeneratedOrderCase {
  spec: OrderCaseSpec;
  documents: GeneratedDoc[];
  expected: {
    summary: { account: string | null; lines: number };
    lines: { key: string; sku: string | null; quantity: number | null; unit: string | null }[];
  };
  matches: Record<string, { choice: string | null; confidence: "high" | "low" } | null>;
  meta: Record<string, unknown>;
}

const enc = (s: string) => new TextEncoder().encode(s);
const customerOf = (spec: OrderCaseSpec) => CUSTOMERS.find((c) => c.account === spec.customer);

export async function generateOrderCase(spec: OrderCaseSpec): Promise<GeneratedOrderCase> {
  const name = spec.customerName ?? customerOf(spec)?.name ?? "Unknown Customer";
  const printed: Printed[] = spec.lines.map((l) => ({
    part: printedPart(spec, l),
    description: printedDescription(l),
    qty: l.qty,
    unit: l.unit,
    spec: l,
  }));
  for (const p of printed) {
    const err = p.spec.modelError;
    const text = `${p.part ?? ""} ${p.description} ${p.qty} ${p.unit ?? ""}`.toLowerCase();
    if (err?.quantity && new RegExp(`(^|\\D)${err.quantity}(\\D|$)`).test(text))
      throw new Error(`${spec.id}: misread quantity ${err.quantity} appears in the line`);
    if (err?.unit && text.includes(err.unit.toLowerCase()))
      throw new Error(`${spec.id}: misread unit ${err.unit} appears in the line`);
  }
  const header = {
    company: `Purchasing, ${name}`,
    account: spec.printAccount && spec.customer ? `Account: ${spec.customer}` : null,
    po: `PO number: ${spec.po}`,
    date: `Required by: ${spec.requestedDate}`,
  };
  type Where = (label: string) => { quote: string | null; page: number | null; row: number | null };
  const at = (value: string | null, w: ReturnType<Where>) =>
    value === null ? loc(null, null) : { value, ...w };
  const headerAnswer = (where: Where) => ({
    customerName: at(name, where(header.company)),
    customerAccount: header.account ? at(spec.customer, where(header.account)) : loc(null, null),
    poNumber: at(spec.po, where(header.po)),
    requestedDate: at(spec.requestedDate, where(header.date)),
  });

  const documents: GeneratedDoc[] = [];
  const attachment = spec.format !== "email";
  const bodyLines = attachment ? printed.filter((p) => p.spec.repeatInBody) : printed;
  const style = spec.bodyStyle ?? "list";
  const render = style === "table" ? tableLine : style === "prose" ? proseLine : listLine;

  if (spec.format !== "pdf" && spec.sender) {
    const intro = attachment
      ? [
          `Please find our order ${spec.po} attached.`,
          ...(bodyLines.length ? ["", "Also adding:"] : []),
        ]
      : ["Please supply the following:"];
    const lines = [
      `From: ${spec.sender.name} <${spec.sender.address}>`,
      "To: orders@in.orders.example.com",
      "Date: 2026-11-30T09:12:00.000Z",
      `Subject: Order ${spec.po}`,
      "",
      "Hi team,",
      "",
      ...intro,
      ...(style === "table" && bodyLines.length ? ["Part | Description | Qty | Unit"] : []),
      ...bodyLines.map(render),
      "",
      ...(attachment ? [] : [header.po, header.date]),
      "",
      "Thanks,",
      spec.sender.name,
      header.company,
      ...(header.account && !attachment ? [header.account] : []),
    ];
    const text = lines.join("\n");
    const inBody = (label: string) => ({
      quote: text.includes(label) ? label : null,
      page: null,
      row: null,
    });
    const scripted = {
      ...headerAnswer(inBody),
      ...(attachment
        ? {
            poNumber: loc(spec.po, `Subject: Order ${spec.po}`),
            requestedDate: loc(null, null),
            customerAccount: loc(null, null),
          }
        : {}),
      lines: bodyLines.map((p) => lineAnswer(p, render(p), null, null)),
    };
    documents.push({
      filename: "email.txt",
      bytes: enc(text),
      contentType: "text/plain",
      scripted,
    });
  }

  if (spec.format === "email+pdf" || spec.format === "email+scan" || spec.format === "pdf") {
    const cols = [50, 140, 400, 460];
    const rowText = (p: Printed) =>
      [p.part ?? "", p.description, p.qty, p.unit ?? ""].filter(Boolean).join(" ");
    const layout: PageLayout = (pg) => {
      pg.text(50, 40, "PURCHASE ORDER", { size: 16, bold: true });
      pg.text(50, 66, header.company, { size: 11 });
      pg.text(50, 84, header.po, { size: 10 });
      if (header.account) pg.text(300, 84, header.account, { size: 10 });
      pg.text(50, 102, header.date, { size: 10 });
      ["Part no", "Description", "Qty", "Unit"].forEach((h, i) => {
        pg.text(cols[i] ?? 50, 136, h, { size: 9, bold: true });
      });
      printed.forEach((p, i) => {
        const y = 156 + i * 18;
        pg.text(cols[0] ?? 50, y, p.part ?? "", { size: 9 });
        pg.text(cols[1] ?? 140, y, p.description, { size: 9 });
        pg.text(cols[2] ?? 400, y, p.qty, { size: 9 });
        pg.text(cols[3] ?? 460, y, p.unit ?? "", { size: 9 });
      });
    };
    const scan = spec.format === "email+scan";
    const bytes = scan
      ? await renderScannedPdf([layout], { seed: spec.po.length * 31 })
      : await renderTextPdf([layout]);
    const onPage = (label: string) => ({ quote: label, page: 1, row: null });
    documents.push({
      filename: `${scan ? "scan" : "po"}-${spec.po.toLowerCase()}.pdf`,
      bytes,
      contentType: "application/pdf",
      scripted: {
        ...headerAnswer(onPage),
        lines: printed.map((p) => lineAnswer(p, rowText(p), 1, null)),
      },
    });
  }

  if (spec.format === "email+xlsx" || spec.format === "email+csv") {
    const rows: string[][] = [[header.company], [header.po]];
    if (header.account) rows.push([header.account]);
    rows.push([header.date], [], ["Part number", "Description", "Quantity", "UOM"]);
    const first = rows.length + 1;
    for (const p of printed) rows.push([p.part ?? "", p.description, p.qty, p.unit ?? ""]);
    const rowOf = (label: string) => ({
      quote: null,
      page: null,
      row: rows.findIndex((r) => r[0] === label) + 1,
    });
    const scripted = {
      ...headerAnswer(rowOf),
      lines: printed.map((p, i) => lineAnswer(p, null, null, first + i)),
    };
    if (spec.format === "email+xlsx") {
      const wb = xlsxUtils.book_new();
      xlsxUtils.book_append_sheet(wb, xlsxUtils.aoa_to_sheet(rows), "Order");
      documents.push({
        filename: `order-${spec.po.toLowerCase()}.xlsx`,
        bytes: new Uint8Array(xlsxWrite(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer),
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        scripted,
      });
    } else {
      const csv = rows
        .map((r) => r.map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(","))
        .join("\n");
      documents.push({
        filename: `order-${spec.po.toLowerCase()}.csv`,
        bytes: enc(csv),
        contentType: "text/csv",
        scripted,
      });
    }
  }

  // Keys follow the check's rule: printed part number (or description) plus occurrence.
  const seen = new Map<string, number>();
  const keyFor = (p: Printed) => {
    const base = p.part ? normalizeKey(p.part) : `DESC:${normalizeKey(p.description)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return `line:${base}:${n}`;
  };
  const drafted = [...(attachment ? bodyLines : []), ...printed];
  const keyed = new Map<Printed, string>();
  for (const p of drafted) {
    const key = keyFor(p);
    if (!keyed.has(p)) keyed.set(p, key);
  }
  const matches: GeneratedOrderCase["matches"] = {};
  for (const p of printed) {
    const m = p.spec.match;
    if (!m) continue;
    const query = [p.part, p.description].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    matches[query] =
      m === "abstain"
        ? null
        : typeof m === "object"
          ? { choice: m.wrong, confidence: "high" }
          : { choice: p.spec.sku, confidence: m };
  }
  return {
    spec,
    documents,
    expected: {
      summary: {
        account: spec.customer && customerOf(spec) ? spec.customer : null,
        lines: drafted.length,
      },
      lines: printed
        .filter((p) => !p.spec.notKeyed)
        .map((p) => ({ key: keyed.get(p) ?? "", sku: p.spec.sku, ...p.spec.keyed })),
    },
    matches,
    meta: {
      tags: spec.tags,
      settings: {
        currency: "USD",
        ...(spec.dateOrder === null ? {} : { dateOrder: spec.dateOrder ?? "dmy" }),
      },
      ...(spec.sender && spec.format !== "pdf"
        ? {
            intake: {
              from: spec.sender.address,
              fromName: spec.sender.name,
              subject: `Order ${spec.po}`,
            },
          }
        : {}),
    },
  };
}

export const referenceFiles = () => {
  const csv = (header: string[], rows: string[][]) =>
    enc(
      [header, ...rows]
        .map((r) => r.map((c) => (/[",]/.test(c) ? `"${c}"` : c)).join(","))
        .join("\n"),
    );
  return {
    catalog: {
      filename: "catalog.csv",
      bytes: csv(
        ["SKU", "Description", "Unit", "Pack size"],
        CATALOG.map((c) => [c.sku, c.description, c.unit, String(c.packSize)]),
      ),
    },
    customers: {
      filename: "customers.csv",
      bytes: csv(
        ["Account", "Name", "Email"],
        CUSTOMERS.map((c) => [c.account, c.name, c.emails]),
      ),
    },
    aliases: {
      filename: "aliases.csv",
      bytes: csv(
        ["Customer", "Customer part number", "SKU"],
        ALIASES.map((a) => [a.customer, a.partNumber, a.sku]),
      ),
    },
  };
};

export { k };
