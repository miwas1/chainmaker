import { definePack } from "@kit/core";
import { matchLines, summarize } from "./checks";
import { inputs, reference } from "./definition";
import { LineSchema, SummarySchema } from "./schemas";
import { uiManifest } from "./ui";

export default definePack({
  id: "__SLUG__",
  name: "__NAME__",
  version: "0.1.0",
  inputs,
  reference,
  checks: [matchLines],
  result: {
    kinds: ["matched", "unknown_code"],
    itemSchema: LineSchema,
    summarySchema: SummarySchema,
    summarize,
  },
  ui: uiManifest,
  exports: [{ id: "lines-csv", label: "Lines (CSV)", format: "csv" }],
});
