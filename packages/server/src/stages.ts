import {
  type AnyPack,
  type CheckContext,
  type CheckSettings,
  type Flag,
  hasUnresolvedBlock,
  type ReferenceAccessor,
  type RunInfo,
} from "@kit/core";
import type { Llm } from "@kit/llm";
import {
  assemble,
  createMatcher,
  createReferenceAccessor,
  type DocumentRun,
  documentRunFlags,
  extractDocument,
  extractedContext,
  type PreparedDocument,
  prepareDocument,
  runChecks,
  verifyExtraction,
} from "@kit/pipeline";
import type { OrgData, OrgSettings, RunRecord } from "./data";

/**
 * Pipeline stages with persistence. Each loads its inputs from D1/R2, calls the pure stage
 * functions from @kit/pipeline, writes results back and returns only small values, so each
 * is safe to run as an idempotent Workflow step.
 */

export function checkSettings(
  settings: OrgSettings | null,
  fallbackCurrency = "USD",
): CheckSettings {
  return {
    currency: settings?.currency ?? fallbackCurrency,
    dateOrder: settings?.dateOrder ?? undefined,
    locale: settings?.locale ?? "en",
  };
}

export async function prepareStage(
  data: OrgData,
  runId: string,
  documentId: string,
): Promise<{ pages: number; blocked: boolean }> {
  const doc = await data.documents.get(documentId);
  if (!doc || doc.runId !== runId) throw new Error(`document ${documentId} not found for run`);
  const bytes = await data.files.getBytes(doc.r2Key);
  if (!bytes) throw new Error(`document ${documentId} bytes missing`);
  const prepared = await prepareDocument({
    documentId,
    filename: doc.filename,
    contentType: doc.contentType,
    bytes,
    inputKind: doc.inputKind,
  });
  const preparedKey = await data.files.put(
    `runs/${runId}/prepared/${documentId}.json`,
    JSON.stringify(prepared),
    "application/json",
  );
  await data.documents.update(documentId, {
    docType: prepared.type,
    pageCount: prepared.pageCount,
    preparedKey,
    problems: prepared.problems,
  });
  return { pages: prepared.pageCount, blocked: hasUnresolvedBlock(prepared.problems) };
}

export async function extractStage(
  pack: AnyPack,
  data: OrgData,
  llm: Llm,
  runId: string,
  documentId: string,
): Promise<{ status: string }> {
  const doc = await data.documents.get(documentId);
  if (!doc?.preparedKey) throw new Error(`document ${documentId} is not prepared`);
  const input = pack.inputs[doc.inputKind];
  if (!input) throw new Error(`unknown input kind ${doc.inputKind}`);
  const prepared = await data.files.getJson<PreparedDocument>(doc.preparedKey);
  const bytes = await data.files.getBytes(doc.r2Key);
  if (!prepared || !bytes) throw new Error(`document ${documentId} data missing`);
  const extraction = await extractDocument({
    input,
    prepared,
    bytes,
    llm,
    meta: { orgId: data.orgId, runId, step: `extract:${doc.inputKind}` },
  });
  let rawKey: string | null = null;
  let verifiedKey: string | null = null;
  let flags = extraction.flags;
  let stats: unknown = null;
  if (extraction.status === "ok") {
    const verification = verifyExtraction(input.extract.schema, extraction.raw, prepared);
    rawKey = await data.files.put(
      `runs/${runId}/extractions/${documentId}.raw.json`,
      JSON.stringify(extraction.raw),
      "application/json",
    );
    verifiedKey = await data.files.put(
      `runs/${runId}/extractions/${documentId}.verified.json`,
      JSON.stringify(verification.data),
      "application/json",
    );
    flags = [...flags, ...verification.flags];
    stats = verification.stats;
  }
  await data.extractions.upsert({
    runId,
    documentId,
    inputKind: doc.inputKind,
    status: extraction.status,
    rawKey,
    verifiedKey,
    flags,
    stats,
    model: extraction.model,
    callIds: extraction.callIds,
  });
  return { status: extraction.status };
}

/** Loads the reference versions recorded on the run as in-memory accessors for the checks. */
export async function loadReference(
  pack: AnyPack,
  data: OrgData,
  versions: Record<string, { setId: string; version: number }>,
): Promise<Record<string, ReferenceAccessor<unknown>>> {
  const out: Record<string, ReferenceAccessor<unknown>> = {};
  for (const [name, def] of Object.entries(pack.reference)) {
    const v = versions[name];
    const rows = v ? await data.reference.rows(v.setId) : [];
    out[name] = createReferenceAccessor({
      setId: v?.setId ?? `missing:${name}`,
      version: v?.version ?? 0,
      rows,
      normalize: (def as { normalizeKey?: (k: string) => string }).normalizeKey,
    });
  }
  return out;
}

/** How the run arrived, for `ctx.run`. The sender comes from the checked email headers. */
export function runInfo(run: RunRecord): RunInfo {
  return run.channel === "email" && run.intake
    ? {
        channel: "email",
        email: {
          from: run.intake.from,
          fromName: run.intake.fromName,
          subject: run.intake.subject,
        },
      }
    : { channel: run.channel === "replay" ? "replay" : "upload", email: null };
}

/** Run flags the kit adds from how the run arrived. */
function intakeFlags(run: RunRecord): Flag[] {
  const skipped = run.intake?.skippedAttachments ?? 0;
  return skipped > 0
    ? [
        {
          code: "attachments_skipped",
          severity: "review",
          message: `${skipped} attachment${skipped === 1 ? " was" : "s were"} not read (unsupported type or too many). Check the original email.`,
        },
      ]
    : [];
}

export async function checkAndAssembleStage(
  pack: AnyPack,
  data: OrgData,
  llm: Llm,
  runId: string,
): Promise<{ items: number }> {
  const run = await data.runs.get(runId);
  if (!run) throw new Error("run not found");
  const docs = await data.documents.listByRun(runId);
  const extractions = await data.extractions.listByRun(runId);
  const documentRuns: DocumentRun[] = [];
  for (const doc of docs) {
    const ex = extractions.find((e) => e.documentId === doc.id);
    const verified = ex?.verifiedKey ? await data.files.getJson<unknown>(ex.verifiedKey) : null;
    documentRuns.push({
      input: {
        documentId: doc.id,
        filename: doc.filename,
        contentType: doc.contentType,
        inputKind: doc.inputKind,
      },
      prepared: {
        documentId: doc.id,
        filename: doc.filename,
        type: (doc.docType ?? "unknown") as PreparedDocument["type"],
        sha256: doc.sha256,
        size: doc.size,
        pageCount: doc.pageCount ?? 0,
        mediaType: doc.contentType,
        problems: doc.problems,
      },
      extraction: {
        status: (ex?.status ?? "skipped") as "ok" | "failed" | "skipped",
        raw: null,
        model: ex?.model ?? null,
        callIds: (ex?.callIds ?? []) as string[],
        flags: ex?.status === "ok" ? [] : ((ex?.flags ?? []) as never[]),
      },
      verification:
        verified !== null
          ? { data: verified, flags: (ex?.flags ?? []) as never[], stats: ex?.stats as never }
          : null,
    });
  }
  const settings = checkSettings(await data.settings.get());
  const ctx: CheckContext = {
    extracted: extractedContext(pack, documentRuns),
    reference: await loadReference(pack, data, run.referenceVersions),
    settings,
    run: runInfo(run),
    match: createMatcher(llm, { orgId: data.orgId, runId }),
  };
  const { drafts, runFlags } = await runChecks(pack, ctx);
  const assembled = assemble(pack, ctx, drafts, [
    ...intakeFlags(run),
    ...documentRunFlags(documentRuns),
    ...runFlags,
  ]);
  await data.items.replaceForRun(runId, assembled.items);
  await data.runs.update(runId, {
    status: "ready_for_review",
    stage: "ready",
    summary: assembled.summary,
    runFlags: assembled.runFlags,
    readyAt: new Date().toISOString(),
    pageCount: docs.reduce((n, d) => n + (d.pageCount ?? 0), 0),
  });
  return { items: assembled.items.length };
}
