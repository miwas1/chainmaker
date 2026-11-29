/**
 * pnpm --filter kit-tests fixtures
 *
 * The kit's test cases: synthetic orders (PDF, text, an email with an attachment) and the
 * scripted model answers, recorded through the real createLlm record path.
 */
import path from "node:path";
import { normalizeKey } from "@kit/core";
import { recordSyntheticCases, type SyntheticCase } from "@kit/evals/node";
import { renderTextPdf } from "@kit/testing/node";
import pack from "../pack";

const enc = (s: string) => new TextEncoder().encode(s);
const reference = {
  catalog: {
    filename: "catalog.csv",
    bytes: enc(
      "Code,Description\nSKU-100,Widget small\nSKU-200,Widget large\nSKU-300,Gadget blue\nSKU-400,Gadget red\n",
    ),
  },
  aliases: { filename: "aliases.csv", bytes: enc("Part number,Code\nACME-W1,SKU-100\n") },
};

interface Printed {
  code: string;
  description: string;
  qty: string;
  /** What the scripted model reads, when it misreads. */
  read?: { quantity?: string };
  /** The truth the desk keyed. */
  sku: string | null;
  quantity: number | null;
}

const lineText = (l: Printed) => `${l.code} ${l.description} ${l.qty}`;
const answer = (
  title: string,
  titleQuote: string,
  lines: Printed[],
  loc: (l: Printed) => { quote: string; page: number | null },
) => ({
  title: { value: title, quote: titleQuote, page: loc(lines[0] as Printed).page, row: null },
  lines: lines.map((l) => ({
    code: l.code,
    description: l.description,
    quantity: l.read?.quantity ?? l.qty,
    ...loc(l),
    row: null,
  })),
});

async function pdf(title: string, lines: Printed[]) {
  return renderTextPdf([
    (p) => {
      p.text(50, 40, `Order ${title}`, { size: 14, bold: true });
      lines.forEach((l, i) => {
        const y = 90 + i * 18;
        p.text(50, y, l.code, { size: 10 });
        p.text(160, y, l.description, { size: 10 });
        p.text(420, y, l.qty, { size: 10 });
      });
    },
  ]);
}

const text = (title: string, lines: Printed[]) =>
  [`Order ${title}`, "", ...lines.map(lineText)].join("\n");
const expected = (lines: Printed[]) => ({
  summary: { lines: lines.length, unknownCodes: lines.filter((l) => l.sku === null).length },
  lines: lines.map((l) => ({
    key: `line:${normalizeKey(l.code)}:1`,
    sku: l.sku,
    quantity: l.quantity,
  })),
});
const L = (
  code: string,
  description: string,
  qty: string,
  sku: string | null,
  extra: Partial<Printed> = {},
): Printed => ({
  code,
  description,
  qty,
  sku,
  quantity: Number(qty),
  ...extra,
});

async function pdfCase(
  id: string,
  tags: string[],
  title: string,
  lines: Printed[],
): Promise<SyntheticCase> {
  const filename = `order-${title.toLowerCase()}.pdf`;
  return {
    id,
    inputs: [
      {
        kind: "document",
        filename,
        bytes: await pdf(title, lines),
        contentType: "application/pdf",
      },
    ],
    reference,
    expected: expected(lines),
    meta: { tags, settings: { currency: "NGN" } },
    scripted: {
      [filename]: answer(title, `Order ${title}`, lines, (l) => ({ quote: lineText(l), page: 1 })),
    },
  };
}

function textCase(
  id: string,
  tags: string[],
  title: string,
  lines: Printed[],
  matches: SyntheticCase["matches"] = {},
): SyntheticCase {
  return {
    id,
    inputs: [
      {
        kind: "document",
        filename: "order.txt",
        bytes: enc(text(title, lines)),
        contentType: "text/plain",
      },
    ],
    reference,
    expected: expected(lines),
    meta: { tags, settings: { currency: "NGN" } },
    scripted: {
      "order.txt": answer(title, `Order ${title}`, lines, (l) => ({
        quote: lineText(l),
        page: null,
      })),
    },
    matches,
  };
}

const k01 = [
  L("SKU-100", "Widget small", "12", "SKU-100"),
  L("SKU-200", "Widget large", "4", "SKU-200"),
];
const k02 = [
  L("ACME-W1", "Small widget", "5", "SKU-100"),
  L("SKU-300", "Gadget blue", "2", "SKU-300"),
];
// The model picks SKU-100 for "Large widget"; the desk keyed SKU-200.
const k03 = [
  L("XQ-77", "Large widget", "3", "SKU-200"),
  L("SKU-400", "Gadget red", "1", "SKU-400"),
];
const k04 = [
  L("ZZ-1", "Fire alarm call point", "2", null, { quantity: 2 }),
  L("SKU-300", "Gadget blue", "6", "SKU-300"),
];
// The model reads 40 where the PDF says 4.
const k05 = [
  L("SKU-100", "Widget small", "4", "SKU-100", { read: { quantity: "40" } }),
  L("SKU-200", "Widget large", "9", "SKU-200"),
];

// An email as the email handler stores it (headers on top), with a PDF attached.
const k06Body = [L("SKU-400", "Gadget red", "7", "SKU-400")];
const k06Pdf = [L("SKU-300", "Gadget blue", "1", "SKU-300")];
const emailText = [
  "From: Pat Buyer <buyer@customer.example>",
  "To: orders@in.kit.example",
  "Date: 2026-11-30T09:12:00.000Z",
  "Subject: Order ORD-6",
  "",
  "Hello, please send:",
  ...k06Body.map(lineText),
  "The rest is in the attached PO.",
].join("\n");

const cases: SyntheticCase[] = [
  await pdfCase("k01-clean-pdf", ["clean"], "ORD-1", k01),
  textCase("k02-alias", ["clean"], "ORD-2", k02),
  textCase("k03-new-part-number", ["matching", "model-error"], "ORD-3", k03, {
    "XQ-77 Large widget": { choice: "SKU-100", confidence: "high" },
  }),
  textCase("k04-unknown-code", ["matching"], "ORD-4", k04),
  await pdfCase("k05-misread-quantity", ["model-error"], "ORD-5", k05),
  {
    id: "k06-email-with-attachment",
    inputs: [
      { kind: "document", filename: "email.txt", bytes: enc(emailText), contentType: "text/plain" },
      {
        kind: "document",
        filename: "po-ord-6.pdf",
        bytes: await pdf("ORD-6", k06Pdf),
        contentType: "application/pdf",
      },
    ],
    reference,
    expected: expected([...k06Body, ...k06Pdf]),
    meta: {
      tags: ["email"],
      settings: { currency: "NGN" },
      intake: { from: "buyer@customer.example", fromName: "Pat Buyer", subject: "Order ORD-6" },
    },
    scripted: {
      "email.txt": {
        title: { value: "ORD-6", quote: "Subject: Order ORD-6", page: null, row: null },
        lines: k06Body.map((l) => ({
          code: l.code,
          description: l.description,
          quantity: l.qty,
          quote: lineText(l),
          page: null,
          row: null,
        })),
      },
      "po-ord-6.pdf": answer("ORD-6", "Order ORD-6", k06Pdf, (l) => ({
        quote: lineText(l),
        page: 1,
      })),
    },
  },
];

await recordSyntheticCases({
  productDir: path.resolve(import.meta.dirname, ".."),
  pack,
  cases,
  onCase: (c, result) => {
    const flagged = result.items.filter((i) => i.flags.some((f) => f.severity !== "info")).length;
    console.log(`${c.id.padEnd(28)} lines=${result.items.length} flagged=${flagged}`);
  },
});
console.log(`Recorded ${cases.length} cases.`);
