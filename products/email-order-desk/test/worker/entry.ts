import { createProductWorker, memoryMailer } from "@kit/server";
import pack from "../../pack";
import config from "../../product.config";
import scorer from "../../scorer";

// Test entry: the same product Worker, with recorded model responses and an in-memory mailbox.
export const mailbox = memoryMailer();
const recordings = import.meta.glob("../../fixtures/llm-cache/*.json", {
  eager: true,
  import: "default",
});
const product = createProductWorker(pack, {
  config,
  scorer,
  recordings: recordings as never,
  mailer: () => mailbox,
});

export default { fetch: product.fetch, email: product.email, scheduled: product.scheduled };
export const RunWorkflow = product.Workflow;
