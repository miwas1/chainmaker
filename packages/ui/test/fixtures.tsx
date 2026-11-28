import type { FieldMeta, Item, UiManifest } from "@kit/core";
import type { ReactNode } from "react";
import { vi } from "vitest";
import { ReviewContext, type ReviewContextValue } from "../src/panels";
import type { AppInfo, RunDetail } from "../src/types";

export const money = (amountMinor: number, currency = "NGN") => ({ amountMinor, currency });

const fieldMeta = (
  path: string,
  format: FieldMeta["format"],
  extra: Partial<FieldMeta> = {},
): FieldMeta => ({
  path,
  label: path.charAt(0).toUpperCase() + path.slice(1),
  format,
  nullable: true,
  ...extra,
});

export const manifest: UiManifest = {
  branding: { name: "Demo", accent: "#0f766e" },
  nav: [{ view: "runs" }],
  views: {
    intake: { title: "New", inputs: ["doc"], reference: [] },
    runs: { columns: ["createdAt"] },
    review: { layout: "split", panels: [{ type: "flags" }] },
    reference: {},
  },
  fields: { amount: { label: "Statement amount" } },
};

export const app: AppInfo = {
  product: { slug: "demo", name: "Demo" },
  manifest,
  fields: {
    item: {
      reference: fieldMeta("reference", "text"),
      amount: fieldMeta("amount", "money"),
      supplier: fieldMeta("supplier", "text"),
      tier: fieldMeta("tier", "text"),
      price: fieldMeta("price", "money"),
      note: fieldMeta("note", "longtext"),
    },
    summary: {
      total: fieldMeta("total", "money"),
      supplierName: fieldMeta("supplierName", "text"),
    },
  },
  kinds: {
    amount_mismatch: "Amount mismatch",
    missing_in_ledger: "Missing in ledger",
    quote: "Quote",
  },
  pack: { id: "demo", version: "0.1.0", inputs: {}, reference: {}, exports: [] },
  user: { id: "u", role: "reviewer" },
  org: { id: "o" },
};

export function item(
  id: string,
  kind: string,
  data: Record<string, unknown>,
  extra: Partial<Item> = {},
): Item {
  return {
    id,
    kind,
    key: `${kind}:${id}`,
    data,
    sources: [],
    fieldSources: {},
    status: "proposed",
    flags: [],
    ...extra,
  };
}

export function detail(items: Item[], runExtra: Partial<RunDetail["run"]> = {}): RunDetail {
  return {
    run: {
      id: "run1",
      status: "in_review",
      stage: "ready",
      channel: "upload",
      packVersion: "0.1.0",
      summary: { total: money(150000), supplierName: "Acme Ltd", currency: "NGN" },
      runFlags: [],
      failureReason: null,
      attempts: 1,
      documentCount: 1,
      pageCount: 1,
      createdBy: "u",
      createdAt: "2026-11-28T10:00:00Z",
      updatedAt: "2026-11-28T10:00:00Z",
      readyAt: null,
      firstOpenedAt: null,
      approvedAt: null,
      exportedAt: null,
      reviewSeconds: 0,
      intake: null,
      ...runExtra,
    },
    items,
    documents: [
      {
        id: "doc1",
        inputKind: "doc",
        filename: "s.pdf",
        contentType: "application/pdf",
        docType: "pdf",
        pageCount: 1,
        problems: [],
      },
    ],
    extractions: [],
    canApprove: true,
  };
}

export function reviewContext(
  d: RunDetail,
  overrides: Partial<ReviewContextValue> = {},
): ReviewContextValue {
  return {
    app,
    detail: d,
    activeItemId: d.items[0]?.id ?? null,
    setActiveItem: vi.fn(),
    openSource: vi.fn(),
    activeSource: null,
    editing: null,
    setEditing: vi.fn(),
    saveField: vi.fn(),
    setItemStatus: vi.fn(),
    resolveItemFlag: vi.fn(),
    resolveRunFlag: vi.fn(),
    canEdit: true,
    ...overrides,
  };
}

export function WithReview({
  value,
  children,
}: {
  value: ReviewContextValue;
  children: ReactNode;
}) {
  return <ReviewContext.Provider value={value}>{children}</ReviewContext.Provider>;
}
