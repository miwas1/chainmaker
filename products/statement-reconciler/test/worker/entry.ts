import { createProductWorker } from "@kit/server";
import pack from "../../pack";
import config from "../../product.config";

// Test entry: same product Worker, with the recorded model responses bundled in.
const recordings = import.meta.glob("../../fixtures/llm-cache/*.json", {
  eager: true,
  import: "default",
});
const product = createProductWorker(pack, { config, recordings: recordings as never });

export default { fetch: product.fetch };
export const RunWorkflow = product.Workflow;
