import { createProductWorker } from "@kit/server";
import pack from "./pack";
import config from "./product.config";
import scorer from "./scorer";

// Local development and the browser test serve the recorded model answers.
const product = createProductWorker(pack, {
  config,
  scorer,
  recordings: import.meta.env.DEV ? import.meta.glob("./fixtures/llm-cache/*.json") : undefined,
});

export default { fetch: product.fetch, email: product.email, scheduled: product.scheduled };
export const RunWorkflow = product.Workflow;
