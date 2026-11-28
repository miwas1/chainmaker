import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import type { AnyPack } from "@kit/core";
import { LlmUnavailableError } from "@kit/llm";
import { createOrgData } from "./data";
import type { KitEnv, RunParams } from "./env";
import { type LlmOptions, llmFor } from "./llm";
import { createLogger } from "./logger";
import { checkAndAssembleStage, extractStage, prepareStage } from "./stages";

/** Plain-language failure reasons. Never includes document contents. */
function failureReason(error: unknown): string {
  if (error instanceof LlmUnavailableError)
    return "The AI models were unavailable. Retry the run in a few minutes.";
  const message = error instanceof Error ? error.message : String(error);
  if (/RecordingMiss|No recorded model response/.test(message))
    return "No recorded model response for this document (replay mode).";
  return "Processing failed. Retry the run; if it fails again, contact support.";
}

/**
 * Builds the pipeline Workflow class for a pack: prepare each document, extract and verify
 * each document, then check and assemble. Steps return only small values; data lives in D1/R2.
 */
export function createRunWorkflow(pack: AnyPack, llmOptions: LlmOptions = {}) {
  return class RunWorkflow extends WorkflowEntrypoint<KitEnv, RunParams> {
    override async run(event: Readonly<WorkflowEvent<RunParams>>, step: WorkflowStep) {
      const { orgId, runId } = event.payload;
      const env = this.env;
      const data = createOrgData(env, orgId);
      const log = createLogger({ orgId, runId, workflowId: event.instanceId });
      try {
        const docIds = await step.do("start", async () => {
          await data.runs.update(runId, {
            status: "processing",
            stage: "prepare",
            failureReason: null,
          });
          return (await data.documents.listByRun(runId)).map((d) => d.id);
        });
        for (const id of docIds) {
          await step.do(
            `prepare:${id}`,
            { retries: { limit: 2, delay: "2 seconds", backoff: "exponential" } },
            () => prepareStage(data, runId, id),
          );
        }
        await step.do("stage:extract", () => data.runs.update(runId, { stage: "extract" }));
        for (const id of docIds) {
          await step.do(
            `extract:${id}`,
            {
              retries: { limit: 1, delay: "15 seconds", backoff: "exponential" },
              timeout: "15 minutes",
            },
            async () => {
              const llm = await llmFor(env, data, log, llmOptions);
              return extractStage(pack, data, llm, runId, id);
            },
          );
        }
        await step.do("stage:check", () => data.runs.update(runId, { stage: "check" }));
        const result = await step.do(
          "check-and-assemble",
          { retries: { limit: 1, delay: "2 seconds" } },
          async () => {
            const llm = await llmFor(env, data, log, llmOptions);
            return checkAndAssembleStage(pack, data, llm, runId);
          },
        );
        log.info("run.ready", { items: result.items });
        return { ok: true, items: result.items };
      } catch (error) {
        log.error("run.failed", { error: error instanceof Error ? error.name : "unknown" });
        await step.do("fail", () =>
          data.runs.update(runId, { status: "failed", failureReason: failureReason(error) }),
        );
        return { ok: false };
      }
    }
  };
}
