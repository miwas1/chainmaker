import type { FieldSource, Flag } from "./items";
import type { Sourced } from "./sources";

export interface FlagOptions {
  /** Field path on the item the flag points at. */
  path: string;
  /** Human label used in messages, e.g. "statement amount". */
  label: string;
  /** Critical fields raise missing/unverified sources and missing values to `block`. */
  critical?: boolean;
}

/**
 * Flags a reviewer must see for one sourced value: missing value, missing source, or a source
 * code could not verify. Checks attach these to the items that use the value.
 */
export function flagsForSourced(value: Sourced<unknown> | undefined, options: FlagOptions): Flag[] {
  const severity = options.critical ? "block" : "review";
  if (!value || value.value === null || value.value === undefined || value.value === "") {
    return [
      {
        code: "value_missing",
        severity: options.critical ? "block" : "review",
        message: `No ${options.label} was found${value?.note ? ` (${value.note})` : ""}.`,
        path: options.path,
      },
    ];
  }
  if (value.sourceStatus === "missing") {
    return [
      {
        code: "source_missing",
        severity,
        message: `The ${options.label} has no source in the document.`,
        path: options.path,
      },
    ];
  }
  if (value.sourceStatus === "unverified") {
    return [
      {
        code: "source_unverified",
        severity,
        message: `Check the ${options.label} against the document: its source could not be verified automatically.`,
        path: options.path,
        sources: value.source ? [value.source] : undefined,
      },
    ];
  }
  return [];
}

export function toFieldSource(value: Sourced<unknown> | undefined): FieldSource | undefined {
  return value?.source ? { source: value.source, status: value.sourceStatus } : undefined;
}

/** Builds a fieldSources map, skipping values without a source. */
export function fieldSources(
  entries: Record<string, Sourced<unknown> | undefined>,
): Record<string, FieldSource> {
  const out: Record<string, FieldSource> = {};
  for (const [path, value] of Object.entries(entries)) {
    const fs = toFieldSource(value);
    if (fs) out[path] = fs;
  }
  return out;
}
