import type { CheckContext, InputDefinition, ReferenceDefinition } from "@kit/core";
import { quotePrompt } from "./prompts/quote";
import { requestPrompt } from "./prompts/request";
import {
  QuoteSchema,
  type RateRow,
  RateRowSchema,
  RequestSchema,
  type UnitRow,
  UnitRowSchema,
} from "./schemas";

export const inputs = {
  request: {
    label: "Quote request",
    accept: ["pdf", "image", "xlsx", "csv", "text"],
    many: false,
    extract: { schema: RequestSchema, prompt: requestPrompt, tier: "balanced" },
  },
  quote: {
    label: "Supplier quotes",
    accept: ["pdf", "image", "xlsx", "csv", "text"],
    many: true,
    extract: { schema: QuoteSchema, prompt: quotePrompt, tier: "balanced" },
  },
} satisfies Record<string, InputDefinition>;

export const reference = {
  units: {
    label: "Unit conversions",
    rowSchema: UnitRowSchema,
    columns: {
      unit: ["Unit", "From unit", "Quoted unit"],
      baseUnit: ["Base unit", "To unit", "Base"],
      factor: ["Factor", "Multiplier", "Base units"],
    },
    key: (row: UnitRow) => row.unit,
    importFrom: ["csv", "xlsx"],
  },
  rates: {
    label: "Currency rates",
    rowSchema: RateRowSchema,
    columns: {
      currency: ["Currency", "Code", "Ccy"],
      rate: ["Rate", "Rate to base", "Exchange rate"],
    },
    key: (row: RateRow) => row.currency.toUpperCase(),
    importFrom: ["csv", "xlsx"],
  },
} satisfies Record<string, ReferenceDefinition<UnitRow> | ReferenceDefinition<RateRow>>;

export type Ctx = CheckContext<typeof inputs, typeof reference>;
