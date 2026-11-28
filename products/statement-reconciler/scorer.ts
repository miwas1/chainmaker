import { formatMoney, type Item } from "@kit/core";
import { defineScorer } from "@kit/evals";
import { z } from "zod";
import type { Mismatch, Summary } from "./schemas";

/** The answer file a competent member of staff would produce (fixtures/cases/<id>/expected.json). */
const ExpectedSchema = z.object({
  currency: z.string(),
  summary: z.object({
    supplierName: z.string(),
    statementDate: z.string(),
    statementBalanceMinor: z.number().int(),
    ledgerBalanceMinor: z.number().int(),
    differenceMinor: z.number().int(),
  }),
  items: z.array(
    z.object({
      kind: z.string(),
      key: z.string(),
      reference: z.string(),
      statementAmountMinor: z.number().int().nullable(),
      ledgerAmountMinor: z.number().int().nullable(),
      differenceMinor: z.number().int(),
    }),
  ),
});

export default defineScorer({
  expectedSchema: ExpectedSchema,
  expected: (answer) => ({
    items: answer.items.map((i) => ({
      key: i.key,
      kind: i.kind,
      label: i.reference,
      values: {
        statementAmount: i.statementAmountMinor,
        ledgerAmount: i.ledgerAmountMinor,
        difference: i.differenceMinor,
      },
    })),
    summary: {
      statementBalance: answer.summary.statementBalanceMinor,
      ledgerBalance: answer.summary.ledgerBalanceMinor,
      difference: answer.summary.differenceMinor,
    },
  }),
  itemValues: (item: Item) => {
    const d = item.data as Mismatch;
    return {
      statementAmount: d.statementAmount?.amountMinor ?? null,
      ledgerAmount: d.ledgerAmount?.amountMinor ?? null,
      difference: d.difference?.amountMinor ?? null,
    };
  },
  summaryValues: (summary) => {
    const s = summary as Summary | null;
    return {
      statementBalance: s?.statementBalance?.amountMinor ?? null,
      ledgerBalance: s?.ledgerBalance?.amountMinor ?? null,
      difference: s?.difference?.amountMinor ?? null,
    };
  },
  // A flag on either amount also covers the difference computed from it.
  flagPaths: {
    statementAmount: ["statementAmount", "reference"],
    ledgerAmount: ["ledgerAmount"],
    difference: ["difference", "statementAmount", "ledgerAmount", "reference"],
  },
  passRule: { wrongUnflagged: 0, missedUnflagged: 0 },
  formatValue: (_field, value) =>
    typeof value === "number"
      ? formatMoney({ amountMinor: value, currency: "USD" })
      : String(value),
});
