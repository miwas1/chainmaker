import { createProductWorker, type KitEnv, memoryMailer } from "@kit/server";
import { createFakeHub, createTestClock } from "@kit/testing";
import pack from "../../pack";
import config from "../../product.config";
import scorer from "../../scorer";

// Test entry: the same product Worker, with recorded model responses, an in-memory mailbox,
// a stand-in billing hub and a clock tests can move.
export const mailbox = memoryMailer();
export const clock = createTestClock();
export const fakeHub = createFakeHub({ product: config.slug, now: clock.now });
const recordings = import.meta.glob("../../fixtures/llm-cache/*.json", {
  eager: true,
  import: "default",
});
const product = createProductWorker(pack, {
  config,
  scorer,
  recordings: recordings as never,
  mailer: () => mailbox,
  billing: { hub: () => fakeHub.client, now: clock.now },
});

/** Runs the daily billing job now (what the cron trigger does). */
export const runDailyBilling = (env: KitEnv) => product.billing.daily(env);

export default { fetch: product.fetch, email: product.email, scheduled: product.scheduled };
export const RunWorkflow = product.Workflow;
