import { definePack, exportColumns, type Item } from "@kit/core";
import { renderExport } from "@kit/exports";
import { ReviewContext, TablePanel } from "@kit/ui";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import pack from "../../pack";
import { MismatchSchema } from "../../schemas";

// Section 14, Phase 4: adding a field to the item schema and one line to the manifest makes it
// appear in the review table and in the export, with no UI code.

const WithDueDate = MismatchSchema.extend({ dueDate: MismatchSchema.shape.statementDate });

function packWithDueDate(withManifestLine: boolean) {
  const table = pack.ui.views.review.panels.find((p) => p.type === "table");
  if (table?.type !== "table") throw new Error("no table panel");
  const panels = pack.ui.views.review.panels.map((p) =>
    p === table
      ? {
          ...table,
          columns: [
            ...table.columns,
            { path: "dueDate", label: "Due date", format: "date" as const },
          ],
        }
      : p,
  );
  return definePack({
    ...pack,
    result: { ...pack.result, itemSchema: withManifestLine ? WithDueDate : MismatchSchema },
    ui: { ...pack.ui, views: { ...pack.ui.views, review: { ...pack.ui.views.review, panels } } },
  });
}

const item: Item = {
  id: "i1",
  kind: "missing_in_ledger",
  key: "missing_in_ledger:INV1",
  data: {
    reference: "INV-1",
    documentType: "invoice",
    statementDate: "2026-10-14",
    statementAmount: { amountMinor: 128450, currency: "NGN" },
    ledgerDate: null,
    ledgerAmount: null,
    difference: { amountMinor: 128450, currency: "NGN" },
    note: "On the statement but not in the ledger.",
    dueDate: "2026-11-13",
  },
  sources: [],
  fieldSources: {},
  status: "approved",
  flags: [],
};

describe("adding a field", () => {
  it("shows the new field in the review table and the export", () => {
    const extended = packWithDueDate(true);
    const table = extended.ui.views.review.panels.find((p) => p.type === "table");
    if (table?.type !== "table") throw new Error("no table panel");
    const html = renderToString(
      <ReviewContext.Provider
        value={{
          app: {
            product: { slug: "x", name: "x" },
            manifest: extended.ui,
            fields: { item: {}, summary: {} },
            kinds: {},
            pack: { id: "x", version: "0", inputs: {}, reference: {}, exports: [] },
            user: { id: "u", role: "reviewer" },
            org: { id: "o" },
          },
          detail: {
            run: { summary: { currency: "NGN" } } as never,
            items: [item],
            documents: [],
            extractions: [],
            canApprove: true,
          },
          activeItemId: null,
          setActiveItem: () => {},
          openSource: () => {},
          activeSource: null,
          editing: null,
          setEditing: () => {},
          saveField: () => {},
          setItemStatus: () => {},
          resolveItemFlag: () => {},
          resolveRunFlag: () => {},
          canEdit: true,
        }}
      >
        <TablePanel panel={table} />
      </ReviewContext.Provider>,
    );
    expect(html).toContain("Due date");
    expect(html).toContain("13 Nov 2026");

    const def = extended.exports[0];
    if (!def) throw new Error("no export");
    const columns = exportColumns(extended, def);
    expect(columns.map((c) => c.header)).toContain("Due date");
    const csv = new TextDecoder().decode(renderExport(def, [item], columns).bytes);
    expect(csv.split("\r\n")[0]).toContain("Due date");
    expect(csv).toContain("2026-11-13");
  });

  it("fails the build when the manifest names a field the schema does not have", () => {
    expect(() => packWithDueDate(false)).toThrow(
      /ui\.views\.review\.panels\[2\]\.columns\[7\]: "dueDate" is not a path in the item schema/,
    );
  });
});
