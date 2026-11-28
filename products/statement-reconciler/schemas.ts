import { sourced, sourcedRecord } from "@kit/core";
import { z } from "zod";

/** What the model extracts from one supplier statement. Amounts stay as printed strings. */
export const StatementSchema = z.object({
  supplierName: sourced(z.string().describe("Supplier (statement issuer) name as printed")),
  statementDate: sourced(z.string().describe("Statement date as printed")),
  periodStart: sourced(z.string().describe("Start of the statement period as printed, if shown")),
  currency: sourced(z.string().describe("Currency code or symbol as printed")),
  openingBalance: sourced(z.string().describe("Opening / brought-forward balance as printed"), {
    critical: true,
  }),
  closingBalance: sourced(z.string().describe("Closing / balance due as printed"), {
    critical: true,
  }),
  lines: z
    .array(
      sourcedRecord(
        {
          date: z.string().describe("Line date as printed"),
          reference: z.string().describe("Invoice, credit note or payment number as printed"),
          description: z.string().describe("Line description as printed"),
          type: z.enum(["invoice", "credit_note", "payment", "other"]).describe("What the line is"),
          amount: z
            .string()
            .describe(
              "Line amount exactly as printed, including any minus sign, CR marker or parentheses",
            ),
        },
        { critical: true, verifyFields: ["date", "reference", "amount"] },
      ),
    )
    .describe(
      "Every transaction line on the statement, in order. Do not include balance-forward or total lines.",
    ),
});

export type Statement = z.output<typeof StatementSchema>;

/** One row of the client's payables ledger export. */
export const LedgerRowSchema = z.object({
  supplier: z.string().min(1),
  documentNumber: z.string().min(1),
  date: z.string().min(1),
  type: z.string().min(1),
  amount: z.string().min(1),
  status: z.string().optional(),
  currency: z.string().optional(),
});

export type LedgerRow = z.output<typeof LedgerRowSchema>;

export const MoneySchema = z.object({
  amountMinor: z.number().int(),
  currency: z.string().length(3),
});

export const MISMATCH_KINDS = [
  "missing_in_ledger",
  "missing_on_statement",
  "amount_mismatch",
  "duplicate_invoice",
  "unposted_credit",
  "payment_not_shown",
] as const;

export type MismatchKind = (typeof MISMATCH_KINDS)[number];

/** One reconciliation finding. `difference` is this item's share of statement minus ledger. */
export const MismatchSchema = z.object({
  reference: z.string(),
  documentType: z.enum(["invoice", "credit_note", "payment", "other"]),
  statementDate: z.string().nullable(),
  statementAmount: MoneySchema.nullable(),
  ledgerDate: z.string().nullable(),
  ledgerAmount: MoneySchema.nullable(),
  difference: MoneySchema.nullable(),
  note: z.string(),
});

export type Mismatch = z.output<typeof MismatchSchema>;

export const SummarySchema = z.object({
  supplierName: z.string().nullable(),
  statementDate: z.string().nullable(),
  currency: z.string().nullable(),
  statementBalance: MoneySchema.nullable(),
  ledgerBalance: MoneySchema.nullable(),
  difference: MoneySchema.nullable(),
  explained: MoneySchema.nullable(),
  unexplained: MoneySchema.nullable(),
  mismatchCount: z.number().int(),
  statementCount: z.number().int(),
});

export type Summary = z.output<typeof SummarySchema>;
