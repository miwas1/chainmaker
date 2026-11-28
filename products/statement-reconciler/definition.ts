import type { CheckContext, InputDefinition, ReferenceDefinition } from "@kit/core";
import { statementPrompt } from "./prompts/statement";
import { type LedgerRow, LedgerRowSchema, StatementSchema } from "./schemas";

export const inputs = {
  statement: {
    label: "Supplier statement",
    accept: ["pdf", "image", "xlsx", "csv"],
    many: true,
    extract: { schema: StatementSchema, prompt: statementPrompt, tier: "balanced" },
  },
} satisfies Record<string, InputDefinition>;

export const reference = {
  ledger: {
    label: "Payables ledger export",
    rowSchema: LedgerRowSchema,
    columns: {
      supplier: ["Supplier", "Supplier Name", "Vendor", "Vendor Name", "Creditor"],
      documentNumber: [
        "Document Number",
        "Doc No",
        "Document No",
        "Invoice Number",
        "Reference",
        "Ref",
      ],
      date: ["Document Date", "Date", "Posting Date", "Invoice Date"],
      type: ["Document Type", "Type", "Doc Type", "Transaction Type"],
      amount: ["Amount", "Value", "Total", "Gross Amount"],
      status: ["Status"],
      currency: ["Currency", "Ccy"],
    },
    key: (row: LedgerRow) => row.documentNumber,
    importFrom: ["csv", "xlsx"],
  },
} satisfies Record<string, ReferenceDefinition<LedgerRow>>;

export type Ctx = CheckContext<typeof inputs, typeof reference>;
