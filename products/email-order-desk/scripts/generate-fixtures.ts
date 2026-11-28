/**
 * pnpm --filter email-order-desk fixtures
 *
 * Writes the synthetic order replay set (familiar customers and an "unfamiliar" group) and
 * records the scripted model's answers through the real createLlm record path.
 */
import path from "node:path";
import { recordSyntheticCases } from "@kit/evals/node";
import pack from "../pack";
import { generateOrderCase, k, type OrderCaseSpec, referenceFiles } from "./documents";

const SAM = { name: "Sam Okafor", address: "sam.okafor@brightline-elec.example" };
const PRIYA = { name: "Priya Shah", address: "purchasing@northgate-fm.example" };
const TOM = { name: "Tom Kelvin", address: "tom@kelvinsons.example" };
const LENA = { name: "Lena Moss", address: "lena.moss@apexbuild.example" };
const DAVE = { name: "Dave Ince", address: "orders@harbourmaint.example" };
const B = "C1001";
const N = "C1002";
const K = "C1003";
const A = "C1004";
const H = "C1005";

export const CASES: OrderCaseSpec[] = [
  // ---------- familiar customers ----------
  {
    id: "o01-brightline-email-clean",
    tags: ["familiar", "clean", "email"],
    customer: B,
    sender: SAM,
    format: "email",
    po: "PO-4512",
    requestedDate: "07/12/2026",
    lines: [
      { sku: "CT-300-BK", part: "alias", qty: "10", unit: "boxes", keyed: k(10, "box") },
      { sku: "MCB-16C", part: "alias", qty: "24", unit: "ea", keyed: k(24, "each") },
      { sku: "TE-25-100", part: "alias", qty: "3", unit: "rolls", keyed: k(3, "roll") },
    ],
  },
  {
    id: "o02-northgate-pdf-clean",
    tags: ["familiar", "clean", "pdf"],
    customer: N,
    sender: PRIYA,
    format: "email+pdf",
    po: "NG-77120",
    requestedDate: "04/12/2026",
    lines: [
      { sku: "GU10-5W-WW", part: "alias", qty: "50", unit: "packs", keyed: k(50, "pack") },
      { sku: "PNL-LED-36", part: "alias", qty: "8", unit: "ctn", keyed: k(8, "carton") },
      { sku: "SKT-2G-WH", part: "alias", qty: "30", unit: "each", keyed: k(30, "each") },
    ],
  },
  {
    id: "o03-kelvin-xlsx-converted",
    tags: ["familiar", "clean", "xlsx"],
    customer: K,
    sender: TOM,
    format: "email+xlsx",
    po: "KS-2209",
    requestedDate: "10/12/2026",
    lines: [
      { sku: "LUG-16-M8", part: "alias", qty: "200", unit: "pcs", keyed: k(4, "pack") },
      { sku: "CND-20", part: "alias", qty: "60", unit: "ea", keyed: k(60, "each") },
      { sku: "GL-M20", part: "alias", qty: "5", unit: "packs of 10", keyed: k(5, "pack") },
    ],
  },
  {
    id: "o04-apex-our-skus",
    tags: ["familiar", "clean", "email"],
    customer: A,
    sender: LENA,
    format: "email",
    po: "APX-0091",
    requestedDate: "02/12/2026",
    lines: [
      { sku: "CT-200-NT", part: "sku", qty: "5", unit: "box", keyed: k(5, "box") },
      { sku: "MCB-32C", part: "sku", qty: "12", unit: "each", keyed: k(12, "each") },
      { sku: "SY-075-3C", part: "sku", qty: "150", unit: "m", keyed: k(150, "m") },
    ],
  },
  {
    id: "o05-harbour-pdf-mixed-codes",
    tags: ["familiar", "clean", "pdf"],
    customer: H,
    sender: DAVE,
    format: "email+pdf",
    po: "HM-3318",
    requestedDate: "08/12/2026",
    lines: [
      { sku: "ER-12-CB", part: "alias", qty: "6", unit: "each", keyed: k(6, "each") },
      { sku: "DB-12W", part: "alias", qty: "2", unit: "each", keyed: k(2, "each") },
      { sku: "WAGO-3", part: "sku", qty: "2", unit: "boxes of 50", keyed: k(2, "box") },
    ],
  },
  {
    id: "o06-missing-unit",
    tags: ["familiar", "unit"],
    customer: B,
    sender: SAM,
    format: "email",
    po: "PO-4520",
    requestedDate: "09/12/2026",
    lines: [
      { sku: "CT-300-BK", part: "alias", qty: "10", unit: null, keyed: k(10, "box") },
      { sku: "MCB-16C", part: "alias", qty: "6", unit: "ea", keyed: k(6, "each") },
    ],
  },
  {
    id: "o07-pack-size-conflict",
    tags: ["familiar", "unit", "pdf"],
    customer: N,
    sender: PRIYA,
    format: "email+pdf",
    po: "NG-77134",
    requestedDate: "11/12/2026",
    lines: [
      { sku: "GU10-5W-WW", part: "alias", qty: "5", unit: "packs of 20", keyed: k(10, "pack") },
      { sku: "SW-1G-2W", part: "alias", qty: "10", unit: "each", keyed: k(10, "each") },
    ],
  },
  {
    id: "o08-pieces-not-whole-packs",
    tags: ["familiar", "unit", "email"],
    customer: K,
    sender: TOM,
    format: "email",
    bodyStyle: "table",
    po: "KS-2215",
    requestedDate: "14/12/2026",
    lines: [
      { sku: "LUG-35-M10", part: "alias", qty: "60", unit: "pcs", keyed: k(3, "pack") },
      { sku: "RCD-40-30", part: "alias", qty: "4", unit: "each", keyed: k(4, "each") },
    ],
  },
  {
    id: "o09-quantity-unclear",
    tags: ["familiar", "quantity", "email"],
    customer: B,
    sender: SAM,
    format: "email",
    po: "PO-4531",
    requestedDate: "15/12/2026",
    lines: [
      { sku: "GLV-NIT-L", part: "alias", qty: "2-3", unit: "boxes", keyed: k(3, "box") },
      { sku: "WAGO-3", part: "alias", qty: "4", unit: "boxes", keyed: k(4, "box") },
    ],
  },
  {
    id: "o10-line-listed-twice",
    tags: ["familiar", "duplicate", "email"],
    customer: A,
    sender: LENA,
    format: "email",
    po: "APX-0102",
    requestedDate: "03/12/2026",
    lines: [
      { sku: "CT-200-NT", part: "sku", qty: "5", unit: "box", keyed: k(5, "box") },
      { sku: "MCB-16C", part: "sku", qty: "10", unit: "each", keyed: k(10, "each") },
      { sku: "CT-200-NT", part: "sku", qty: "5", unit: "box", keyed: k(5, "box"), notKeyed: true },
    ],
  },
  {
    id: "o11-body-repeats-attachment",
    tags: ["familiar", "duplicate", "pdf"],
    customer: H,
    sender: DAVE,
    format: "email+pdf",
    po: "HM-3325",
    requestedDate: "16/12/2026",
    lines: [
      {
        sku: "ER-12-CB",
        part: "alias",
        qty: "6",
        unit: "each",
        keyed: k(6, "each"),
        repeatInBody: true,
      },
      { sku: "DB-12W", part: "alias", qty: "2", unit: "each", keyed: k(2, "each") },
    ],
  },
  {
    id: "o12-new-part-number-matched",
    tags: ["familiar", "matching", "email"],
    customer: N,
    sender: PRIYA,
    format: "email",
    po: "NG-77141",
    requestedDate: "17/12/2026",
    lines: [
      {
        sku: "PNL-LED-36",
        part: "new",
        partNumber: "NG/40999",
        qty: "4",
        unit: "cartons",
        keyed: k(4, "carton"),
        match: "high",
      },
      { sku: "TAPE-19-BK", part: "alias", qty: "20", unit: "packs", keyed: k(20, "pack") },
    ],
  },
  {
    id: "o13-new-part-number-unsure",
    tags: ["familiar", "matching", "email"],
    customer: K,
    sender: TOM,
    format: "email",
    po: "KS-2231",
    requestedDate: "18/12/2026",
    lines: [
      {
        sku: "GL-M20",
        part: "new",
        partNumber: "K-9001",
        description: "Gland 20mm nylon",
        qty: "10",
        unit: "packs",
        keyed: k(10, "pack"),
        match: "low",
      },
      { sku: "CND-25", part: "alias", qty: "30", unit: "ea", keyed: k(30, "each") },
    ],
  },
  {
    id: "o14-item-not-stocked",
    tags: ["familiar", "matching", "email"],
    customer: B,
    sender: SAM,
    format: "email",
    po: "PO-4544",
    requestedDate: "18/12/2026",
    lines: [
      {
        sku: null,
        part: "new",
        partNumber: "BL-FA01",
        description: "Fire alarm call point red",
        qty: "2",
        unit: "each",
        keyed: k(null, null),
        match: "abstain",
      },
      { sku: "MCB-32C", part: "alias", qty: "8", unit: "ea", keyed: k(8, "each") },
    ],
  },
  {
    id: "o15-model-picks-wrong-sku",
    tags: ["familiar", "matching", "model-error", "email"],
    customer: A,
    sender: LENA,
    format: "email",
    po: "APX-0117",
    requestedDate: "21/12/2026",
    lines: [
      {
        sku: null,
        part: "none",
        description: "MCB 32A type B single pole",
        qty: "6",
        unit: "each",
        keyed: k(null, null),
        match: { wrong: "MCB-32C" },
      },
      { sku: "RCD-40-30", part: "sku", qty: "2", unit: "each", keyed: k(2, "each") },
    ],
  },
  {
    id: "o16-model-misreads-quantity",
    tags: ["familiar", "model-error", "email"],
    customer: B,
    sender: SAM,
    format: "email",
    po: "PO-4550",
    requestedDate: "22/12/2026",
    lines: [
      {
        sku: "TE-25-100",
        part: "alias",
        qty: "3",
        unit: "rolls",
        keyed: k(3, "roll"),
        modelError: { quantity: "8" },
      },
      { sku: "CT-200-NT", part: "alias", qty: "4", unit: "boxes", keyed: k(4, "box") },
    ],
  },
  {
    id: "o17-model-misreads-unit",
    tags: ["familiar", "model-error", "email"],
    customer: N,
    sender: PRIYA,
    format: "email",
    po: "NG-77150",
    requestedDate: "22/12/2026",
    lines: [
      {
        sku: "SKT-2G-WH",
        part: "alias",
        qty: "30",
        unit: "each",
        keyed: k(30, "each"),
        modelError: { unit: "boxes" },
      },
      { sku: "SW-1G-2W", part: "alias", qty: "12", unit: "each", keyed: k(12, "each") },
    ],
  },
  {
    id: "o18-scanned-po",
    tags: ["familiar", "scanned"],
    customer: K,
    sender: TOM,
    format: "email+scan",
    po: "KS-2240",
    requestedDate: "23/12/2026",
    lines: [
      { sku: "LUG-16-M8", part: "alias", qty: "100", unit: "pcs", keyed: k(2, "pack") },
      { sku: "CND-25", part: "alias", qty: "40", unit: "ea", keyed: k(40, "each") },
      { sku: "RCD-40-30", part: "alias", qty: "2", unit: "each", keyed: k(2, "each") },
    ],
  },
  {
    id: "o19-date-ambiguous",
    tags: ["familiar", "date", "email"],
    customer: H,
    sender: DAVE,
    format: "email",
    po: "HM-3330",
    requestedDate: "03/04/2027",
    dateOrder: null,
    lines: [
      { sku: "DB-12W", part: "alias", qty: "1", unit: "each", keyed: k(1, "each") },
      { sku: "ER-12-CB", part: "alias", qty: "4", unit: "each", keyed: k(4, "each") },
    ],
  },
  {
    id: "o20-dozens-converted",
    tags: ["familiar", "unit", "email"],
    customer: A,
    sender: LENA,
    format: "email",
    po: "APX-0123",
    requestedDate: "05/01/2027",
    lines: [
      { sku: "TAPE-19-BK", part: "sku", qty: "5", unit: "dozen", keyed: k(6, "pack") },
      { sku: "GLV-NIT-M", part: "sku", qty: "2", unit: "boxes", keyed: k(2, "box") },
    ],
  },
  {
    id: "o21-northgate-csv",
    tags: ["familiar", "clean", "csv"],
    customer: N,
    sender: PRIYA,
    format: "email+csv",
    po: "NG-77166",
    requestedDate: "06/01/2027",
    lines: [
      { sku: "SW-1G-2W", part: "alias", qty: "25", unit: "each", keyed: k(25, "each") },
      { sku: "TAPE-19-BK", part: "alias", qty: "10", unit: "pkt", keyed: k(10, "pack") },
      { sku: "PNL-LED-36", part: "alias", qty: "2", unit: "cartons of 4", keyed: k(2, "carton") },
    ],
  },
  {
    id: "o22-account-number-from-other-address",
    tags: ["familiar", "email"],
    customer: K,
    sender: { name: "Tom Kelvin", address: "tkelvin.home@mail.example" },
    printAccount: true,
    format: "email",
    po: "KS-2251",
    requestedDate: "07/01/2027",
    lines: [
      { sku: "GL-M20", part: "alias", qty: "3", unit: "packs", keyed: k(3, "pack") },
      { sku: "CND-20", part: "alias", qty: "20", unit: "ea", keyed: k(20, "each") },
    ],
  },

  {
    id: "o23-new-part-number-wrong-sku",
    tags: ["familiar", "matching", "model-error", "email"],
    customer: K,
    sender: TOM,
    format: "email",
    po: "KS-2263",
    requestedDate: "08/01/2027",
    lines: [
      {
        sku: "CND-20",
        part: "new",
        partNumber: "K-7020",
        description: "Conduit 20mm white 3m lengths",
        qty: "40",
        unit: "ea",
        keyed: k(40, "each"),
        match: { wrong: "CND-25" },
      },
      { sku: "RCD-40-30", part: "alias", qty: "3", unit: "each", keyed: k(3, "each") },
    ],
  },

  // ---------- unfamiliar: new customers, layouts and wording the prompt was not written for ----------
  {
    id: "u01-new-customer-our-skus",
    tags: ["unfamiliar", "email"],
    customer: null,
    customerName: "Delta Rail Services Ltd",
    sender: { name: "Ola Ade", address: "ops@deltarail.example" },
    format: "email",
    po: "DRS-551",
    requestedDate: "08/12/2026",
    lines: [
      { sku: "MCB-16C", part: "sku", qty: "10", unit: "each", keyed: k(10, "each") },
      { sku: "CND-25", part: "sku", qty: "15", unit: "ea", keyed: k(15, "each") },
    ],
  },
  {
    id: "u02-new-customer-own-codes",
    tags: ["unfamiliar", "matching", "email"],
    customer: null,
    customerName: "Riverside Schools Trust",
    sender: { name: "Mark Bell", address: "estates@riverside.example" },
    format: "email",
    bodyStyle: "table",
    po: "RST-0042",
    requestedDate: "09/12/2026",
    lines: [
      {
        sku: "GU10-5W-WW",
        part: "new",
        partNumber: "RS-001",
        qty: "12",
        unit: "packs",
        keyed: k(12, "pack"),
        match: "high",
      },
      {
        sku: "SW-1G-2W",
        part: "new",
        partNumber: "RS-002",
        qty: "6",
        unit: "each",
        keyed: k(6, "each"),
        match: "high",
      },
    ],
  },
  {
    id: "u03-prose-descriptions-only",
    tags: ["unfamiliar", "matching", "email"],
    customer: B,
    sender: SAM,
    format: "email",
    bodyStyle: "prose",
    po: "PO-4561",
    requestedDate: "10/12/2026",
    lines: [
      {
        sku: "CT-300-BK",
        part: "none",
        qty: "4",
        unit: "boxes",
        keyed: k(4, "box"),
        match: "high",
      },
      {
        sku: "TE-25-100",
        part: "none",
        qty: "2",
        unit: "rolls",
        keyed: k(2, "roll"),
        match: "high",
      },
    ],
  },
  {
    id: "u04-spreadsheet-odd-units",
    tags: ["unfamiliar", "xlsx"],
    customer: H,
    sender: DAVE,
    format: "email+xlsx",
    po: "HM-3341",
    requestedDate: "11/12/2026",
    lines: [
      { sku: "ER-12-CB", part: "alias", qty: "10", unit: "No.", keyed: k(10, "each") },
      { sku: "DB-12W", part: "sku", qty: "1", unit: "nr", keyed: k(1, "each") },
    ],
  },
  {
    id: "u05-body-and-pdf-mixed-codes",
    tags: ["unfamiliar", "duplicate", "pdf"],
    customer: K,
    sender: TOM,
    format: "email+pdf",
    po: "KS-2260",
    requestedDate: "12/12/2026",
    lines: [
      { sku: "LUG-16-M8", part: "alias", qty: "50", unit: "pcs", keyed: k(1, "pack") },
      { sku: "RCD-40-30", part: "sku", qty: "2", unit: "each", keyed: k(2, "each") },
      {
        sku: "CND-20",
        part: "alias",
        qty: "100",
        unit: "ea",
        keyed: k(100, "each"),
        repeatInBody: true,
      },
    ],
  },
  {
    id: "u06-pieces-and-metres",
    tags: ["unfamiliar", "unit", "email"],
    customer: A,
    sender: LENA,
    format: "email",
    po: "APX-0131",
    requestedDate: "13/12/2026",
    lines: [
      { sku: "CT-300-BK", part: "sku", qty: "500", unit: "pcs", keyed: k(5, "box") },
      { sku: "TE-15-100", part: "sku", qty: "250", unit: "m", keyed: k(3, "roll") },
    ],
  },
  {
    id: "u07-trade-abbreviations",
    tags: ["unfamiliar", "unit", "email"],
    customer: A,
    sender: LENA,
    format: "email",
    bodyStyle: "table",
    po: "APX-0138",
    requestedDate: "14/12/2026",
    lines: [
      { sku: "SY-075-3C", part: "sku", qty: "75", unit: "lm", keyed: k(75, "m") },
      { sku: "WAGO-3", part: "sku", qty: "2", unit: "bx", keyed: k(2, "box") },
      { sku: "PNL-LED-36", part: "sku", qty: "8", unit: "pcs", keyed: k(2, "carton") },
    ],
  },
];

const productDir = path.resolve(import.meta.dirname, "..");
const generated = await Promise.all(CASES.map((spec) => generateOrderCase(spec)));
await recordSyntheticCases({
  productDir,
  pack,
  cases: generated.map((g) => ({
    id: g.spec.id,
    inputs: g.documents.map((d) => ({
      kind: "order",
      filename: d.filename,
      bytes: d.bytes,
      contentType: d.contentType,
    })),
    reference: referenceFiles(),
    expected: g.expected,
    meta: g.meta,
    scripted: Object.fromEntries(g.documents.map((d) => [d.filename, d.scripted])),
    matches: g.matches,
  })),
  onCase: (c, result) => {
    const flagged = result.items.filter((i) => i.flags.some((f) => f.severity !== "info")).length;
    const blocks = result.items.filter((i) => i.flags.some((f) => f.severity === "block")).length;
    console.log(
      `${c.id.padEnd(40)} lines=${String(result.items.length).padStart(2)} flagged=${String(flagged).padStart(2)} blocked=${String(blocks).padStart(2)} run=[${result.runFlags.map((f) => f.code).join(",")}]`,
    );
  },
});
console.log(`Recorded ${CASES.length} cases.`);
