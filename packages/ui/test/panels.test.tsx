import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CustomComponentsContext, PanelView, useReview } from "../src/panels";
import { findQuoteItems } from "../src/pdf";
import { SourceChip, SourceViewer } from "../src/source";
import { detail, item, money, reviewContext, WithReview } from "./fixtures";

function Hello() {
  const { detail } = useReview();
  return <p>{detail.items.length} items from a custom component</p>;
}

const pdfSource = { kind: "pdf" as const, documentId: "doc1", page: 2, quote: "INV-1 1,000.00" };

describe("summary panel", () => {
  it("shows summary fields with labels and formats", () => {
    render(
      <WithReview value={reviewContext(detail([]))}>
        <PanelView panel={{ type: "summary", fields: ["supplierName", "total"] }} />
      </WithReview>,
    );
    const panel = screen.getByTestId("summary-panel");
    expect(within(panel).getByText("Acme Ltd")).toBeTruthy();
    expect(within(panel).getByText("1,500.00 NGN")).toBeTruthy();
    expect(within(panel).getByText("SupplierName")).toBeTruthy();
  });
});

describe("table panel", () => {
  const items = [
    item(
      "a",
      "amount_mismatch",
      { reference: "INV-1", amount: money(100000) },
      {
        fieldSources: { amount: { source: pdfSource, status: "verified" } },
        flags: [
          { code: "source_unverified", severity: "block", message: "Check it", path: "reference" },
        ],
      },
    ),
    item("b", "missing_in_ledger", { reference: "INV-2", amount: money(5000) }),
    item("c", "missing_in_ledger", { reference: "INV-3", amount: null }),
  ];

  it("renders manifest columns, groups by kind and shows source chips", () => {
    const ctx = reviewContext(detail(items));
    render(
      <WithReview value={ctx}>
        <PanelView
          panel={{
            type: "table",
            source: "items",
            groupBy: "kind",
            columns: [{ path: "reference" }, { path: "amount", format: "money" }],
          }}
        />
      </WithReview>,
    );
    const table = screen.getByTestId("items-table");
    expect(within(table).getByText("Statement amount")).toBeTruthy();
    expect(within(table).getByText("Amount mismatch")).toBeTruthy();
    expect(within(table).getByText("Missing in ledger")).toBeTruthy();
    expect(within(table).getByText("1,000.00")).toBeTruthy();
    const chip = within(table).getByTitle("Source verified");
    chip.click();
    expect(ctx.openSource).toHaveBeenCalledWith(pdfSource);
  });

  it("selects a row on click and opens the editor on double click", async () => {
    const ctx = reviewContext(detail(items));
    render(
      <WithReview value={ctx}>
        <PanelView panel={{ type: "table", source: "items", columns: [{ path: "reference" }] }} />
      </WithReview>,
    );
    await userEvent.click(screen.getByText("INV-2"));
    expect(ctx.setActiveItem).toHaveBeenCalledWith("b");
    await userEvent.dblClick(screen.getByText("INV-3"));
    expect(ctx.setEditing).toHaveBeenCalledWith({ itemId: "c", path: "reference" });
  });

  it("shows an empty state when there are no items", () => {
    render(
      <WithReview value={reviewContext(detail([]))}>
        <PanelView panel={{ type: "table", source: "items", columns: [{ path: "reference" }] }} />
      </WithReview>,
    );
    expect(screen.getByText("Nothing to review")).toBeTruthy();
  });
});

describe("form panel", () => {
  it("shows the active item's fields and edits one", async () => {
    const ctx = reviewContext(
      detail([item("a", "amount_mismatch", { reference: "INV-1", note: "hello" })]),
      { editing: { itemId: "a", path: "note" } },
    );
    render(
      <WithReview value={ctx}>
        <PanelView panel={{ type: "form", source: "item", fields: ["reference", "note"] }} />
      </WithReview>,
    );
    expect(screen.getByText("INV-1")).toBeTruthy();
    const editor = screen.getByLabelText("Note");
    await userEvent.clear(editor);
    await userEvent.type(editor, "changed");
    await userEvent.click(screen.getByText("Save"));
    expect(ctx.saveField).toHaveBeenCalledWith("a", "note", "changed");
  });
});

describe("compare panel", () => {
  it("pivots items into a grid and highlights the best value per row", () => {
    const items = [
      item("1", "quote", { supplier: "Alpha", tier: "100 pcs", price: money(1200, "USD") }),
      item("2", "quote", { supplier: "Beta", tier: "100 pcs", price: money(1100, "USD") }),
      item("3", "quote", { supplier: "Alpha", tier: "500 pcs", price: money(1000, "USD") }),
    ];
    render(
      <WithReview value={reviewContext(detail(items))}>
        <PanelView
          panel={{
            type: "compare",
            rows: "tier",
            columns: "supplier",
            value: "price",
            best: "min",
          }}
        />
      </WithReview>,
    );
    const grid = screen.getByTestId("compare-panel");
    expect(within(grid).getByText("Alpha")).toBeTruthy();
    expect(within(grid).getByText("500 pcs")).toBeTruthy();
    const best = grid.querySelector('[data-best="true"]');
    expect(best?.textContent).toContain("11.00");
    expect(within(grid).getAllByText("—").length).toBe(1);
  });
});

describe("flags panel", () => {
  it("lists run and item flags and resolves them", async () => {
    const d = detail(
      [
        item(
          "a",
          "amount_mismatch",
          { reference: "INV-1" },
          { flags: [{ code: "x", severity: "review", message: "Item needs a look" }] },
        ),
      ],
      {
        runFlags: [
          {
            code: "total_mismatch",
            severity: "block",
            message: "Items do not explain the difference",
          },
        ],
      },
    );
    const ctx = reviewContext(d);
    render(
      <WithReview value={ctx}>
        <PanelView panel={{ type: "flags", title: "Needs attention" }} />
      </WithReview>,
    );
    expect(screen.getByText("Needs attention (2)")).toBeTruthy();
    expect(screen.getByText("Blocks approval")).toBeTruthy();
    const buttons = screen.getAllByText("Mark checked");
    await userEvent.click(buttons[0] as HTMLElement);
    expect(ctx.resolveRunFlag).toHaveBeenCalledWith(0);
    await userEvent.click(buttons[1] as HTMLElement);
    expect(ctx.resolveItemFlag).toHaveBeenCalledWith("a", 0);
  });
});

describe("custom panel", () => {
  it("renders a registered component with the review context", () => {
    render(
      <CustomComponentsContext.Provider value={{ hello: Hello }}>
        <WithReview value={reviewContext(detail([item("a", "quote", {})]))}>
          <PanelView panel={{ type: "custom", component: "hello", title: "Custom" }} />
        </WithReview>
      </CustomComponentsContext.Provider>,
    );
    expect(screen.getByText("1 items from a custom component")).toBeTruthy();
  });

  it("explains a missing registration", () => {
    render(
      <WithReview value={reviewContext(detail([]))}>
        <PanelView panel={{ type: "custom", component: "nope" }} />
      </WithReview>,
    );
    expect(screen.getByText(/is not registered/)).toBeTruthy();
  });
});

describe("source chips", () => {
  it("look different for verified, unverified and missing sources", () => {
    render(
      <>
        <SourceChip source={{ source: pdfSource, status: "verified" }} />
        <SourceChip source={{ source: pdfSource, status: "unverified" }} />
        <SourceChip source={undefined} />
      </>,
    );
    expect(screen.getByTitle("Source verified").dataset.status).toBe("verified");
    expect(screen.getByTitle(/not verified/).dataset.status).toBe("unverified");
    expect(screen.getByText("no source")).toBeTruthy();
  });
});

describe("PDF quote highlighting", () => {
  it("maps a quote to the text-layer items it covers", () => {
    const items = ["14/10/2026", "INV-1042", "Hex bolts", "1,284.50", "15/10/2026", "INV-1043"];
    expect(findQuoteItems(items, "14/10/2026 INV-1042 Hex bolts 1,284.50")).toEqual([0, 1, 2, 3]);
    expect(findQuoteItems(items, "inv-1043")).toEqual([5]);
    expect(findQuoteItems(items, "INV-9999")).toEqual([]);
  });
});

describe("spreadsheet source viewer", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("opens the grid and highlights the cited row", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              type: "xlsx",
              pageCount: 1,
              sheets: [
                {
                  name: "Statement",
                  rows: [
                    { row: 1, cells: ["Date", "Ref"] },
                    { row: 2, cells: ["14/10/2026", "INV-1"] },
                  ],
                },
              ],
            }),
            {
              headers: { "content-type": "application/json" },
            },
          ),
      ),
    );
    Element.prototype.scrollIntoView = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SourceViewer
          source={{ kind: "sheet", documentId: "doc1", sheet: "Statement", row: 2 }}
          documents={detail([]).documents}
        />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(document.querySelector('[data-row="2"]')?.className).toContain("kit-highlight-row"),
    );
    expect(document.querySelector('[data-row="1"]')?.className ?? "").not.toContain(
      "kit-highlight-row",
    );
  });
});
