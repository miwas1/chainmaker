import type { Flag, Item } from "@kit/core";
import {
  BUCKETS,
  type Bucket,
  type CaseReport,
  type PassRule,
  type ReplayReport,
  type ScoredValue,
  type Scorer,
} from "./types";

function canonical(value: unknown): string {
  if (value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export const deepEqual = (a: unknown, b: unknown) => canonical(a) === canonical(b);

const attention = (f: Flag) => !f.resolved && f.severity !== "info";
const brief = (f: Flag) => ({
  code: f.code,
  severity: f.severity,
  message: f.message,
  path: f.path,
});

export function emptyCounts(): Record<Bucket, number> {
  return Object.fromEntries(BUCKETS.map((b) => [b, 0])) as Record<Bucket, number>;
}

/** Whether an item carries a flag that tells the reviewer to look at this field. */
function fieldFlagged(item: Item, field: string, scorer: Scorer): boolean {
  const paths = scorer.flagPaths?.[field] ?? [field];
  return item.flags.some(
    (f) =>
      attention(f) && (!f.path || paths.some((p) => f.path === p || f.path?.startsWith(`${p}.`))),
  );
}

/**
 * Pairs produced items with expected items by key and puts every expected value in a bucket.
 * Wrong values count as flagged only if a flag on that item covers the field. Missing items
 * count as flagged if a run-level blocking flag exists. Summary values are covered by any
 * run-level review or blocking flag.
 */
export function scoreCase<E>(args: {
  scorer: Scorer<E>;
  answer: E;
  items: Item[];
  summary: unknown;
  runFlags: Flag[];
}): { values: ScoredValue[]; counts: Record<Bucket, number> } {
  const { scorer, items, runFlags } = args;
  const equals = scorer.equals ?? ((_f: string, a: unknown, b: unknown) => deepEqual(a, b));
  const expected = scorer.expected(args.answer);
  const values: ScoredValue[] = [];
  const byKey = new Map(items.map((i) => [i.key, i]));
  const runBlock = runFlags.some((f) => attention(f) && f.severity === "block");
  const runAttention = runFlags.some(attention);

  for (const exp of expected.items) {
    const item = byKey.get(exp.key);
    byKey.delete(exp.key);
    for (const [field, expectedValue] of Object.entries(exp.values)) {
      if (!item) {
        values.push({
          key: exp.key,
          kind: exp.kind,
          field,
          bucket: runBlock ? "missed_flagged" : "missed_unflagged",
          expected: expectedValue,
          produced: undefined,
          flagged: runBlock,
          sources: [],
          flags: [],
        });
        continue;
      }
      const produced = scorer.itemValues(item)[field];
      const flagged = fieldFlagged(item, field, scorer);
      let bucket: Bucket;
      // An empty value is an abstention only when a flag tells the reviewer to fill it in;
      // left empty silently, it is a miss.
      if (produced === null || produced === undefined)
        bucket =
          expectedValue === null || expectedValue === undefined
            ? "correct"
            : flagged
              ? "abstained"
              : "missed_unflagged";
      else if (equals(field, expectedValue, produced)) bucket = "correct";
      else bucket = flagged ? "wrong_flagged" : "wrong_unflagged";
      values.push({
        key: exp.key,
        kind: exp.kind,
        field,
        bucket,
        expected: expectedValue,
        produced,
        flagged,
        sourceStatus: item.fieldSources[field]?.status,
        sources: item.fieldSources[field] ? [item.fieldSources[field].source] : item.sources,
        flags: item.flags.map(brief),
      });
    }
  }

  for (const item of byKey.values()) {
    values.push({
      key: item.key,
      kind: item.kind,
      field: "(item)",
      bucket: "extra",
      expected: undefined,
      produced: item.data,
      flagged: item.flags.some(attention),
      sources: item.sources,
      flags: item.flags.map(brief),
    });
  }

  const producedSummary = scorer.summaryValues(args.summary);
  for (const [field, expectedValue] of Object.entries(expected.summary)) {
    const produced = producedSummary[field];
    let bucket: Bucket;
    if (produced === null || produced === undefined)
      bucket =
        expectedValue === null || expectedValue === undefined
          ? "correct"
          : runAttention
            ? "abstained"
            : "missed_unflagged";
    else if (equals(`summary.${field}`, expectedValue, produced)) bucket = "correct";
    else bucket = runAttention ? "wrong_flagged" : "wrong_unflagged";
    values.push({
      key: "summary",
      kind: "summary",
      field,
      bucket,
      expected: expectedValue,
      produced,
      flagged: runAttention,
      sources: [],
      flags: runFlags.filter(attention).map(brief),
    });
  }

  if (scorer.formatValue) {
    for (const v of values) {
      if (v.field === "(item)") continue;
      if (v.expected !== undefined && v.expected !== null)
        v.expectedText = scorer.formatValue(v.field, v.expected);
      if (v.produced !== undefined && v.produced !== null)
        v.producedText = scorer.formatValue(v.field, v.produced);
    }
  }
  const counts = emptyCounts();
  for (const v of values) counts[v.bucket]++;
  return { values, counts };
}

export function resolvedPassRule(rule: PassRule | undefined): ReplayReport["passRule"] {
  return {
    wrongUnflagged: rule?.wrongUnflagged ?? 0,
    missedUnflagged: rule?.missedUnflagged ?? 0,
    maxAbstentionRate: rule?.maxAbstentionRate,
  };
}

function expectedValueCount(counts: Record<Bucket, number>): number {
  return BUCKETS.filter((b) => b !== "extra").reduce((n, b) => n + counts[b], 0);
}

export function caseFailures(
  counts: Record<Bucket, number>,
  rule: ReplayReport["passRule"],
): string[] {
  const failures: string[] = [];
  if (counts.wrong_unflagged > rule.wrongUnflagged)
    failures.push(`${counts.wrong_unflagged} wrong value(s) with no flag`);
  if (counts.missed_unflagged > rule.missedUnflagged)
    failures.push(`${counts.missed_unflagged} expected value(s) missing with no flag`);
  const total = expectedValueCount(counts);
  if (
    rule.maxAbstentionRate !== undefined &&
    total > 0 &&
    counts.abstained / total > rule.maxAbstentionRate
  ) {
    failures.push(
      `abstention rate ${(counts.abstained / total).toFixed(2)} above ${rule.maxAbstentionRate}`,
    );
  }
  return failures;
}

/** Totals, rates and the pass decision over all cases. */
export function summarizeReport(args: {
  product: string;
  packVersion: string;
  mode: string;
  passRule: PassRule | undefined;
  cases: CaseReport[];
  wallMs: number;
}): ReplayReport {
  const rule = resolvedPassRule(args.passRule);
  const totals = emptyCounts();
  for (const c of args.cases) for (const b of BUCKETS) totals[b] += c.counts[b];
  const all = args.cases.flatMap((c) => c.values);
  const expectedTotal = expectedValueCount(totals);
  const correct = all.filter((v) => v.bucket === "correct" && v.key !== "summary");
  const withSource = all.filter((v) => v.sourceStatus !== undefined);
  const caseErrors = args.cases.some((c) => c.error);
  return {
    product: args.product,
    packVersion: args.packVersion,
    createdAt: new Date().toISOString(),
    mode: args.mode,
    passRule: rule,
    passed: !caseErrors && caseFailures(totals, rule).length === 0,
    totals,
    rates: {
      abstention: expectedTotal ? totals.abstained / expectedTotal : 0,
      overFlagging: correct.length ? correct.filter((v) => v.flagged).length / correct.length : 0,
      verifiedSourceShare: withSource.length
        ? withSource.filter((v) => v.sourceStatus === "verified").length / withSource.length
        : 0,
      accuracy: expectedTotal ? totals.correct / expectedTotal : 1,
    },
    cases: args.cases,
    criticalFailures: all.filter(
      (v) => v.bucket === "wrong_unflagged" || v.bucket === "missed_unflagged",
    ),
    costMicroUsd: args.cases.reduce((n, c) => n + c.costMicroUsd, 0),
    wallMs: args.wallMs,
  };
}
