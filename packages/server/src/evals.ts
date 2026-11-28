import type { AnyPack } from "@kit/core";
import {
  type CaseReport,
  caseFailures,
  emptyCounts,
  resolvedPassRule,
  type Scorer,
  scoreCase,
  summarizeReport,
} from "@kit/evals";
import type { Llm } from "@kit/llm";
import { runPipelineInMemory } from "@kit/pipeline";
import type { OrgData } from "./data";
import { checkSettings, loadReference } from "./stages";

/**
 * In-app replay sets (docs/BUILD_SPEC.md, Phase 9): the same pipeline and scorer as
 * `pnpm replay`, over a customer's historical cases stored in their own org. Cases are checked
 * against the org's active reference data.
 */
export async function runEvalCase(args: {
  pack: AnyPack;
  scorer: Scorer;
  data: OrgData;
  llm: Llm;
  resultId: string;
  caseId: string;
}): Promise<{ passed: boolean }> {
  const { pack, scorer, data } = args;
  const started = Date.now();
  const cases = await data.evals.listCases(
    (await data.evals.getResult(args.resultId))?.setId ?? "",
  );
  const c = cases.find((x) => x.id === args.caseId);
  if (!c) throw new Error("case not found");
  let report: CaseReport;
  try {
    const versions: Record<string, { setId: string; version: number }> = {};
    for (const name of Object.keys(pack.reference)) {
      const active = await data.reference.activeSet(name);
      if (active) versions[name] = { setId: active.id, version: active.version };
    }
    const documents = [];
    for (const f of c.files) {
      const bytes = await data.files.getBytes(f.r2Key);
      if (!bytes) throw new Error(`file missing: ${f.filename}`);
      documents.push({
        documentId: `${c.id}:${f.filename}`,
        filename: f.filename,
        contentType: f.contentType,
        bytes,
        inputKind: f.kind,
      });
    }
    const result = await runPipelineInMemory({
      pack,
      documents,
      reference: await loadReference(pack, data, versions),
      llm: args.llm,
      settings: checkSettings(await data.settings.get()),
      meta: { orgId: data.orgId, runId: `eval:${args.resultId}` },
      newId: (i) => `${c.id}:item-${i}`,
    });
    const answer = scorer.expectedSchema.parse(c.expected);
    const { values, counts } = scoreCase({
      scorer,
      answer,
      items: result.items,
      summary: result.summary,
      runFlags: result.runFlags,
    });
    const failures = caseFailures(counts, resolvedPassRule(scorer.passRule));
    report = {
      id: c.name,
      tags: [],
      passed: failures.length === 0,
      failures,
      counts,
      values,
      runFlags: result.runFlags.map((f) => ({
        code: f.code,
        severity: f.severity,
        message: f.message,
      })),
      itemCount: result.items.length,
      expectedItemCount: scorer.expected(answer).items.length,
      costMicroUsd: 0,
      modelCalls: 0,
      wallMs: Date.now() - started,
    };
  } catch (error) {
    report = {
      id: c.name,
      tags: [],
      passed: false,
      failures: ["case could not run"],
      counts: emptyCounts(),
      values: [],
      runFlags: [],
      itemCount: 0,
      expectedItemCount: 0,
      costMicroUsd: 0,
      modelCalls: 0,
      wallMs: Date.now() - started,
      error: error instanceof Error ? error.message : "failed",
    };
  }
  await data.files.put(
    `evals/${args.resultId}/cases/${c.id}.json`,
    JSON.stringify(report),
    "application/json",
  );
  return { passed: report.passed };
}

/** Combines the per-case reports into the set's report (same shape as the CLI's report.json). */
export async function finishEvalResult(args: {
  pack: AnyPack;
  scorer: Scorer;
  data: OrgData;
  resultId: string;
  mode: "live" | "replay";
}) {
  const { data } = args;
  const result = await data.evals.getResult(args.resultId);
  if (!result) throw new Error("result not found");
  const cases: CaseReport[] = [];
  for (const c of await data.evals.listCases(result.setId)) {
    const r = await data.files.getJson<CaseReport>(
      data.files.key(`evals/${args.resultId}/cases/${c.id}.json`),
    );
    if (r) cases.push(r);
  }
  const report = summarizeReport({
    product: args.pack.id,
    packVersion: args.pack.version,
    mode: args.mode,
    passRule: args.scorer.passRule,
    cases,
    wallMs: cases.reduce((n, c) => n + c.wallMs, 0),
  });
  const reportKey = await data.files.put(
    `evals/${args.resultId}/report.json`,
    JSON.stringify(report),
    "application/json",
  );
  await data.evals.updateResult(args.resultId, {
    status: "done",
    passed: report.passed,
    totals: report.totals,
    reportKey,
    finishedAt: new Date().toISOString(),
  });
  return { passed: report.passed };
}
