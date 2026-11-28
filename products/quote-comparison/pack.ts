import { definePack } from "@kit/core";
import { compareQuotes, summarize } from "./checks";
import { inputs, reference } from "./definition";
import { CellSchema, SummarySchema } from "./schemas";
import { uiManifest } from "./ui";

export default definePack({
  id: "quote-comparison",
  name: "Supplier quote comparison",
  version: "0.1.0",
  inputs,
  reference,
  checks: [compareQuotes],
  result: {
    kinds: ["quote_cell"],
    itemSchema: CellSchema,
    summarySchema: SummarySchema,
    summarize,
  },
  ui: uiManifest,
  exports: [
    {
      id: "comparison-xlsx",
      label: "Comparison workbook (XLSX)",
      format: "xlsx",
      pivot: true,
      statuses: ["approved", "edited", "proposed"],
    },
  ],
});
