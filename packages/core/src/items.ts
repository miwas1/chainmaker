import type { SourceRef, SourceStatus } from "./sources";

export type FlagSeverity = "info" | "review" | "block";

export interface Flag {
  /** Stable code, e.g. "unit_ambiguous", "source_unverified", "total_mismatch". */
  code: string;
  severity: FlagSeverity;
  /** Plain language for the reviewer. Never contains document text. */
  message: string;
  /** Field within the item, e.g. "statementAmount". */
  path?: string;
  sources?: SourceRef[];
  /** Set when a reviewer has looked at the flag and accepted the value. */
  resolved?: { by: string; at: string; note?: string };
}

/** Flag codes every product gets. */
export const KIT_FLAGS = {
  source_missing: "source_missing",
  source_unverified: "source_unverified",
  value_missing: "value_missing",
  low_confidence_match: "low_confidence_match",
  parse_ambiguous: "parse_ambiguous",
  document_unreadable: "document_unreadable",
  schema_repair_failed: "schema_repair_failed",
} as const;

export type ItemStatus = "proposed" | "approved" | "edited" | "rejected";

export interface FieldSource {
  source: SourceRef;
  status: SourceStatus;
}

/** One row of the result the reviewer works on. */
export interface Item<D = unknown> {
  id: string;
  kind: string;
  data: D;
  sources: SourceRef[];
  /** Source per data field (dotted path), so every value can show its own chip. */
  fieldSources: Record<string, FieldSource>;
  status: ItemStatus;
  flags: Flag[];
  /** Stable key used to pair produced and expected items in replay tests. */
  key: string;
}

/** What a check emits; the kit assigns ids and status. */
export interface ItemDraft<D = unknown> {
  kind: string;
  key: string;
  data: D;
  sources?: SourceRef[];
  fieldSources?: Record<string, FieldSource>;
  flags?: Flag[];
}

const RANK: Record<FlagSeverity, number> = { block: 3, review: 2, info: 1 };

export function unresolved(flags: Flag[]): Flag[] {
  return flags.filter((f) => !f.resolved);
}

export function hasUnresolvedBlock(flags: Flag[]): boolean {
  return flags.some((f) => f.severity === "block" && !f.resolved);
}

/**
 * Highest unresolved severity that needs a reviewer (block 3, review 2; 0 when clean or only
 * info notes), for sorting flagged items first.
 */
export function flagRank(flags: Flag[]): number {
  return Math.max(
    0,
    ...unresolved(flags)
      .filter((f) => f.severity !== "info")
      .map((f) => RANK[f.severity]),
  );
}

/** Flags that should make a reviewer look (review or block, unresolved). */
export function attentionFlags(flags: Flag[]): Flag[] {
  return unresolved(flags).filter((f) => f.severity !== "info");
}
