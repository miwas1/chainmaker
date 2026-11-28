import type { AnyPack, Limits } from "@kit/core";
import { sha256Hex } from "@kit/pipeline";
import type { OrgData, OrgSettings, RunIntake, RunRecord } from "./data";
import type { KitEnv } from "./env";

/** Start and end of the current quota period (calendar month, UTC). */
export function currentPeriod(now = new Date()): { from: string; to: string } {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) - 1);
  return { from: from.toISOString(), to: to.toISOString() };
}

/**
 * Runs and pages used this period against the org's limits: the stricter of the plan's limits
 * (products with billing) and the operator's quotas in org settings.
 */
export async function quotaStatus(
  data: OrgData,
  settings: OrgSettings | null,
  planLimits?: Limits | null,
) {
  const period = currentPeriod();
  const used = await data.runs.countSince(period.from, period.to);
  // The stricter of the plan's limit and any operator quota (operators can still cap an org).
  const stricter = (a: number | null | undefined, b: number | null | undefined) =>
    a == null ? (b ?? null) : b == null ? a : Math.min(a, b);
  const runsLimit = stricter(planLimits?.runsPerPeriod, settings?.quotas?.runsPerPeriod);
  const pagesLimit = stricter(planLimits?.pagesPerPeriod, settings?.quotas?.pagesPerPeriod);
  const near = (u: number, l: number | null) => l !== null && l > 0 && u / l >= 0.8;
  const over = (u: number, l: number | null) => l !== null && u >= l;
  return {
    periodStart: period.from,
    periodEnd: period.to,
    runsUsed: used.runs,
    runsLimit,
    pagesUsed: used.pages,
    pagesLimit,
    nearLimit: near(used.runs, runsLimit) || near(used.pages, pagesLimit),
    overLimit: over(used.runs, runsLimit) || over(used.pages, pagesLimit),
  };
}

export interface RunFile {
  kind: string;
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}

/** Active version of every reference set, or the label of the first one never imported. */
export async function activeReferenceVersions(
  pack: AnyPack,
  data: OrgData,
): Promise<{ versions: RunRecord["referenceVersions"] } | { missing: string }> {
  const versions: RunRecord["referenceVersions"] = {};
  for (const [name, def] of Object.entries(pack.reference)) {
    const active = await data.reference.activeSet(name);
    if (!active) return { missing: def.label };
    versions[name] = { setId: active.id, version: active.version };
  }
  return { versions };
}

/**
 * Creates a run from validated files (upload or email), stores them, records the documents,
 * starts the pipeline Workflow and writes the audit entry. Callers check roles, limits and
 * file types first.
 */
export async function startRun(
  pack: AnyPack,
  env: KitEnv,
  data: OrgData,
  args: {
    channel: "upload" | "email";
    createdBy: string;
    /** Null for runs no user started (email). */
    auditUserId: string | null;
    referenceVersions: RunRecord["referenceVersions"];
    files: RunFile[];
    runId?: string;
    intake?: RunIntake;
  },
): Promise<RunRecord> {
  const run = await data.runs.create({
    id: args.runId,
    channel: args.channel,
    packVersion: pack.version,
    referenceVersions: args.referenceVersions,
    createdBy: args.createdBy,
    documentCount: args.files.length,
    intake: args.intake,
  });
  for (const f of args.files) {
    const id = crypto.randomUUID();
    const r2Key = await data.files.put(`runs/${run.id}/documents/${id}`, f.bytes, f.contentType);
    await data.documents.create({
      id,
      runId: run.id,
      inputKind: f.kind,
      filename: f.filename,
      contentType: f.contentType,
      sha256: await sha256Hex(f.bytes),
      size: f.bytes.byteLength,
      r2Key,
    });
  }
  const workflowId = `${run.id}-1`;
  await env.RUN_WORKFLOW.create({ id: workflowId, params: { orgId: data.orgId, runId: run.id } });
  await data.runs.update(run.id, { workflowId, status: "processing", stage: "queued" });
  await data.audit.write({
    userId: args.auditUserId,
    action: "run.created",
    targetType: "run",
    targetId: run.id,
    detail: { channel: args.channel, documents: args.files.length },
  });
  return run;
}
