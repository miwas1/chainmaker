import type { AnyPack, CheckContext, Flag, ItemDraft } from "@kit/core";

export interface CheckResult {
  drafts: ItemDraft[];
  runFlags: Flag[];
}

/** Check stage: runs the pack's deterministic checks. Undeclared item kinds fail loudly. */
export async function runChecks(pack: AnyPack, ctx: CheckContext): Promise<CheckResult> {
  const drafts: ItemDraft[] = [];
  const runFlags: Flag[] = [];
  const kinds = new Set(pack.result.kinds);
  for (const check of pack.checks) {
    const out = await check.run(ctx);
    for (const draft of out.items ?? []) {
      if (!kinds.has(draft.kind)) {
        throw new Error(`Check "${check.id}" emitted undeclared item kind "${draft.kind}"`);
      }
      drafts.push(draft);
    }
    runFlags.push(...(out.flags ?? []));
  }
  return { drafts, runFlags };
}
