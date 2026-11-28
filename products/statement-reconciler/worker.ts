import { createProductWorker } from "@kit/server";
import pack from "./pack";
import config from "./product.config";
import scorer from "./scorer";

const product = createProductWorker(pack, {
  config,
  scorer,
  // Local development without API keys (LLM_MODE=replay) serves the synthetic recordings.
  // The branch is removed from production builds.
  recordings: import.meta.env.DEV ? import.meta.glob("./fixtures/llm-cache/*.json") : undefined,
});

export default { fetch: product.fetch, email: product.email, scheduled: product.scheduled };
export const RunWorkflow = product.Workflow;
