import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AnyPack, CheckSettings, ReferenceAccessor } from "@kit/core";
import {
  applyTierOverrides,
  createLlm,
  createRecorder,
  type LlmEnv,
  llmConfigFromEnv,
  type ModelDriver,
  type RecorderMode,
  type TierOverrides,
} from "@kit/llm";
import { fsCacheStore } from "@kit/llm/node";
import {
  createReferenceAccessor,
  importReference,
  prepareDocument,
  runPipelineInMemory,
} from "@kit/pipeline";
import { renderHtmlReport } from "./html";
import { runInfoFromMeta } from "./record";
import { caseFailures, resolvedPassRule, scoreCase, summarizeReport } from "./score";
import type { CaseReport, ReplayReport, Scorer } from "./types";

export interface CaseDef {
  id: string;
  dir: string;
  private: boolean;
  tags: string[];
  meta: { tags?: string[]; settings?: Partial<CheckSettings> } & Record<string, unknown>;
  inputs: { kind: string; filename: string; path: string }[];
  reference: Record<string, string>;
  expectedPath: string;
}

const CONTENT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  txt: "text/plain",
  eml: "message/rfc822",
};

const files = (dir: string) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => statSync(path.join(dir, f)).isFile())
        .sort()
    : [];

/**
 * Reads case folders: inputs/ (or inputs/<input-kind>/ for multi-input packs), reference/<set>.csv|xlsx,
 * expected.json and meta.json. Private cases live under fixtures/private/cases.
 */
export function loadCases(
  productDir: string,
  pack: AnyPack,
  filter: { caseId?: string; tag?: string; includePrivate?: boolean } = {},
): CaseDef[] {
  const roots: { dir: string; private: boolean }[] = [
    { dir: path.join(productDir, "fixtures", "cases"), private: false },
  ];
  if (filter.includePrivate)
    roots.push({ dir: path.join(productDir, "fixtures", "private", "cases"), private: true });
  const kinds = Object.keys(pack.inputs);
  const cases: CaseDef[] = [];
  for (const root of roots) {
    if (!existsSync(root.dir)) continue;
    for (const id of readdirSync(root.dir).sort()) {
      const dir = path.join(root.dir, id);
      if (!statSync(dir).isDirectory()) continue;
      if (filter.caseId && id !== filter.caseId) continue;
      const metaPath = path.join(dir, "meta.json");
      const meta = existsSync(metaPath)
        ? (JSON.parse(readFileSync(metaPath, "utf8")) as CaseDef["meta"])
        : {};
      const tags = meta.tags ?? [];
      if (filter.tag && !tags.includes(filter.tag)) continue;
      const inputsDir = path.join(dir, "inputs");
      const inputs: CaseDef["inputs"] = [];
      const subdirs = existsSync(inputsDir)
        ? readdirSync(inputsDir).filter((f) => statSync(path.join(inputsDir, f)).isDirectory())
        : [];
      if (subdirs.length > 0) {
        for (const kind of subdirs) {
          if (!kinds.includes(kind))
            throw new Error(`${id}: inputs/${kind} is not an input of the pack`);
          for (const f of files(path.join(inputsDir, kind)))
            inputs.push({ kind, filename: f, path: path.join(inputsDir, kind, f) });
        }
      } else {
        if (kinds.length !== 1)
          throw new Error(
            `${id}: put inputs in inputs/<kind>/ folders (pack has ${kinds.length} input kinds)`,
          );
        for (const f of files(inputsDir))
          inputs.push({ kind: kinds[0] as string, filename: f, path: path.join(inputsDir, f) });
      }
      const reference: Record<string, string> = {};
      for (const f of files(path.join(dir, "reference")))
        reference[f.replace(/\.(csv|xlsx)$/i, "")] = path.join(dir, "reference", f);
      cases.push({
        id,
        dir,
        private: root.private,
        tags,
        meta,
        inputs,
        reference,
        expectedPath: path.join(dir, "expected.json"),
      });
    }
  }
  return cases;
}

async function referenceFor(
  pack: AnyPack,
  def: CaseDef,
): Promise<Record<string, ReferenceAccessor<unknown>>> {
  const out: Record<string, ReferenceAccessor<unknown>> = {};
  for (const [name, refDef] of Object.entries(pack.reference)) {
    const file = def.reference[name];
    if (!file) throw new Error(`${def.id}: missing reference/${name}.csv or .xlsx`);
    const bytes = new Uint8Array(readFileSync(file));
    const prepared = await prepareDocument({
      documentId: `ref-${name}`,
      filename: path.basename(file),
      bytes,
      inputKind: name,
    });
    const imported = importReference(refDef, prepared);
    if (imported.fatal) throw new Error(`${def.id}: reference ${name}: ${imported.fatal}`);
    out[name] = createReferenceAccessor({
      setId: `${def.id}:${name}`,
      version: 1,
      rows: imported.rows.map((r, i) => ({ ...r, id: `${name}-${i}` })),
      normalize: refDef.normalizeKey,
    });
  }
  return out;
}

export interface ReplayOptions {
  pack: AnyPack;
  scorer: Scorer;
  productDir: string;
  /** `replay` serves recordings (default); `live` calls models and refreshes recordings. */
  mode?: "replay" | "live";
  tierOverrides?: TierOverrides;
  filter?: { caseId?: string; tag?: string; includePrivate?: boolean };
  env?: LlmEnv;
  /** Replaces the live model (tests). */
  driver?: ModelDriver;
  defaultSettings?: CheckSettings;
  onCase?: (report: CaseReport) => void;
}

/** Runs the same pipeline functions as production over each case and scores the results. */
export async function runReplay(options: ReplayOptions): Promise<ReplayReport> {
  const { pack, scorer } = options;
  const mode = options.mode ?? "replay";
  const started = Date.now();
  const cases = loadCases(options.productDir, pack, options.filter);
  const store = fsCacheStore(path.join(options.productDir, "fixtures", "llm-cache"));
  const rule = resolvedPassRule(scorer.passRule);
  const reports: CaseReport[] = [];

  for (const def of cases) {
    const t0 = Date.now();
    let cost = 0;
    let calls = 0;
    // Private cases are never recorded (docs/BUILD_SPEC.md, section 6.6).
    const recorderMode: RecorderMode =
      mode === "replay" ? "replay" : def.private ? "live" : "record";
    const base = llmConfigFromEnv(options.env ?? (process.env as LlmEnv));
    const config = { ...base, tiers: applyTierOverrides(base.tiers, options.tierOverrides) };
    const llm = createLlm(config, {
      driver: options.driver,
      recorder: createRecorder(recorderMode, store),
      onUsage: (u) => {
        calls++;
        cost += u.costMicroUsd ?? 0;
      },
    });
    try {
      if (def.private && mode === "replay")
        throw new Error("private cases run only with --live (they are never recorded)");
      const answer = scorer.expectedSchema.parse(
        JSON.parse(readFileSync(def.expectedPath, "utf8")),
      );
      const settings: CheckSettings = {
        currency: "USD",
        locale: "en",
        ...options.defaultSettings,
        ...def.meta.settings,
      };
      const result = await runPipelineInMemory({
        pack,
        documents: def.inputs.map((i) => ({
          documentId: `${def.id}:${i.filename}`,
          filename: i.filename,
          contentType: CONTENT_TYPES[i.filename.split(".").pop()?.toLowerCase() ?? ""],
          bytes: new Uint8Array(readFileSync(i.path)),
          inputKind: i.kind,
        })),
        reference: await referenceFor(pack, def),
        llm,
        settings,
        meta: { runId: `replay:${def.id}` },
        newId: (i) => `${def.id}:item-${i}`,
        run: runInfoFromMeta(def.meta),
      });
      const { values, counts } = scoreCase({
        scorer,
        answer,
        items: result.items,
        summary: result.summary,
        runFlags: result.runFlags,
      });
      const failures = caseFailures(counts, rule);
      reports.push({
        id: def.id,
        tags: def.tags,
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
        costMicroUsd: cost,
        modelCalls: calls,
        wallMs: Date.now() - t0,
      });
    } catch (error) {
      reports.push({
        id: def.id,
        tags: def.tags,
        passed: false,
        failures: ["case could not run"],
        counts: Object.fromEntries(
          [
            "correct",
            "wrong_flagged",
            "wrong_unflagged",
            "abstained",
            "missed_flagged",
            "missed_unflagged",
            "extra",
          ].map((b) => [b, 0]),
        ) as CaseReport["counts"],
        values: [],
        runFlags: [],
        itemCount: 0,
        expectedItemCount: 0,
        costMicroUsd: cost,
        modelCalls: calls,
        wallMs: Date.now() - t0,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    const last = reports.at(-1);
    if (last) options.onCase?.(last);
  }
  return summarizeReport({
    product: pack.id,
    packVersion: pack.version,
    mode,
    passRule: scorer.passRule,
    cases: reports,
    wallMs: Date.now() - started,
  });
}

/** Writes report.json and report.html; returns their paths. */
export function writeReport(report: ReplayReport, outDir: string): { json: string; html: string } {
  mkdirSync(outDir, { recursive: true });
  const json = path.join(outDir, "report.json");
  const html = path.join(outDir, "report.html");
  writeFileSync(json, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(html, renderHtmlReport(report));
  return { json, html };
}

export { recordSyntheticCases, type SyntheticCase } from "./record";
