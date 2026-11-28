import {
  type AnyPack,
  type CheckContext,
  type Flag,
  flagRank,
  type Item,
  type ItemDraft,
} from "@kit/core";

export interface Assembled {
  items: Item[];
  summary: unknown;
  runFlags: Flag[];
}

/**
 * Assemble stage: validate items against the pack's item schema, compute the summary, and
 * sort so flagged items come first.
 */
export function assemble(
  pack: AnyPack,
  ctx: CheckContext,
  drafts: ItemDraft[],
  runFlags: Flag[],
  newId: (index: number) => string = () => crypto.randomUUID(),
): Assembled {
  const validated = drafts.map((draft) => {
    const parsed = pack.result.itemSchema.safeParse(draft.data);
    if (!parsed.success) {
      const issues = parsed.error.issues.map(
        (i: { path: PropertyKey[]; message: string }) => `${i.path.join(".")}: ${i.message}`,
      );
      throw new Error(
        `Item of kind "${draft.kind}" does not match the item schema: ${issues.join("; ")}`,
      );
    }
    return { ...draft, data: parsed.data };
  });
  const { summary, flags = [] } = pack.result.summarize(ctx, validated);
  const summaryParsed = pack.result.summarySchema.safeParse(summary);
  if (!summaryParsed.success) throw new Error("Summary does not match the summary schema");
  const ordered = validated
    .map((d, index) => ({ d, index, rank: flagRank(d.flags ?? []) }))
    .sort((a, b) => b.rank - a.rank || a.index - b.index);
  const items: Item[] = ordered.map(({ d }, i) => {
    const sources = [
      ...(d.sources ?? []),
      ...Object.values(d.fieldSources ?? {}).map((fs) => fs.source),
    ];
    const unique = [...new Map(sources.map((s) => [JSON.stringify(s), s])).values()];
    return {
      id: newId(i),
      kind: d.kind,
      key: d.key,
      data: d.data,
      sources: unique,
      fieldSources: d.fieldSources ?? {},
      status: "proposed",
      flags: d.flags ?? [],
    };
  });
  return { items, summary: summaryParsed.data, runFlags: [...runFlags, ...flags] };
}
