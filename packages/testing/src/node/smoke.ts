import { type PageLayout, renderScanPng, renderTextPdf } from "./paint";

/** The facts printed on the smoke-test invoice; the smoke test checks the model finds them. */
export const SMOKE_INVOICE = {
  invoiceNumber: "INV-20431",
  invoiceDate: "2026-10-14",
  totalDue: "1,284.50",
  currency: "USD",
} as const;

const layout: PageLayout = (p) => {
  p.text(50, 50, "Northwind Fasteners Ltd", { size: 16, bold: true });
  p.text(50, 74, "12 Harbour Road, Port Example", { size: 9 });
  p.text(400, 50, "INVOICE", { size: 18, bold: true });
  p.line(50, 110, 545, 110);
  p.text(50, 130, `Invoice number: ${SMOKE_INVOICE.invoiceNumber}`, { size: 11 });
  p.text(50, 148, `Invoice date: ${SMOKE_INVOICE.invoiceDate}`, { size: 11 });
  p.text(50, 190, "Hex bolts M8 x 40 (box of 100)", { size: 10 });
  p.text(545, 190, "1,284.50", { size: 10, align: "right" });
  p.line(50, 220, 545, 220);
  p.text(380, 236, `Total due (${SMOKE_INVOICE.currency})`, { size: 11, bold: true });
  p.text(545, 236, SMOKE_INVOICE.totalDue, { size: 11, bold: true, align: "right" });
};

export async function smokeInvoicePdf(): Promise<Uint8Array> {
  return renderTextPdf([layout]);
}

export function smokeInvoicePng(): Uint8Array {
  return renderScanPng(layout, { scale: 1.5, skewDegrees: 0.8, noise: 0.002, seed: 7 });
}
