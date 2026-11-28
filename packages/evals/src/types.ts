import type { Flag, Item, SourceRef } from "@kit/core";
import type { z } from "zod";

/**
 * Where each expected value lands (docs/BUILD_SPEC.md, section 11.3). `missed_flagged` is an
 * expected item that is absent while a run-level blocking flag told the reviewer to look.
 */
export type Bucket =
  | "correct"
  | "wrong_flagged"
  | "wrong_unflagged"
  | "abstained"
  | "missed_flagged"
  | "missed_unflagged"
  | "extra";

export const BUCKETS: Bucket[] = [
  "correct",
  "wrong_flagged",
  "wrong_unflagged",
  "abstained",
  "missed_flagged",
  "missed_unflagged",
  "extra",
];

export interface ExpectedItemValues {
  key: string;
  kind: string;
  label?: string;
  values: Record<string, unknown>;
}

export interface PassRule {
  /** Maximum wrong values presented as fine. Default 0. */
  wrongUnflagged?: number;
  /** Maximum expected items missing with no flag. Default 0. */
  missedUnflagged?: number;
  /** Optional ceiling on the abstention rate (0-1). */
  maxAbstentionRate?: number;
}

/** A pack's scorer: how to read the answer file and compare produced items with it. */
export interface Scorer<E = unknown> {
  expectedSchema: z.ZodType<E>;
  expected(answer: E): { items: ExpectedItemValues[]; summary: Record<string, unknown> };
  itemValues(item: Item): Record<string, unknown>;
  summaryValues(summary: unknown): Record<string, unknown>;
  /** Item flag paths that cover a scored field (default: the field name itself). */
  flagPaths?: Record<string, string[]>;
  /** Value equality with tolerances. Default: deep equality. */
  equals?(field: string, expected: unknown, produced: unknown): boolean;
  passRule?: PassRule;
  /** Display text for a value in reports (e.g. minor units as an amount). */
  formatValue?(field: string, value: unknown): string;
}

export interface ScoredValue {
  key: string;
  kind: string;
  field: string;
  bucket: Bucket;
  expected: unknown;
  produced: unknown;
  /** Display text, from the scorer's formatValue when given. */
  expectedText?: string;
  producedText?: string;
  flagged: boolean;
  sourceStatus?: string;
  sources: SourceRef[];
  flags: Pick<Flag, "code" | "severity" | "message" | "path">[];
}

export interface CaseReport {
  id: string;
  tags: string[];
  passed: boolean;
  failures: string[];
  counts: Record<Bucket, number>;
  values: ScoredValue[];
  runFlags: Pick<Flag, "code" | "severity" | "message">[];
  itemCount: number;
  expectedItemCount: number;
  costMicroUsd: number;
  modelCalls: number;
  wallMs: number;
  error?: string;
}

export interface ReplayReport {
  product: string;
  packVersion: string;
  createdAt: string;
  mode: string;
  passRule: Required<Pick<PassRule, "wrongUnflagged" | "missedUnflagged">> &
    Pick<PassRule, "maxAbstentionRate">;
  passed: boolean;
  totals: Record<Bucket, number>;
  rates: {
    abstention: number;
    overFlagging: number;
    verifiedSourceShare: number;
    accuracy: number;
  };
  cases: CaseReport[];
  criticalFailures: ScoredValue[];
  costMicroUsd: number;
  wallMs: number;
}
