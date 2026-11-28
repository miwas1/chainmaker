import type { FieldMeta, Flag, Item, SourceRef, UiManifest } from "@kit/core";

/**
 * Shapes returned by the product API (packages/server/src/api.ts). Kept structural here so the
 * browser build never imports server code.
 */

export type Role = "owner" | "reviewer" | "viewer";

export interface AppInfo {
  product: { slug: string; name: string };
  manifest: UiManifest;
  fields: { item: Record<string, FieldMeta>; summary: Record<string, FieldMeta> };
  kinds: Record<string, string>;
  pack: {
    id: string;
    version: string;
    inputs: Record<string, { label: string; accept: string[]; many: boolean }>;
    reference: Record<string, { label: string; importFrom: string[]; columns: string[] }>;
    exports: { id: string; label: string; format: string }[];
  };
  user: { id: string; email?: string; name?: string; role: Role };
  org: { id: string; name?: string };
  quota?: {
    periodStart: string;
    periodEnd: string;
    runsUsed: number;
    runsLimit: number | null;
    pagesUsed: number;
    pagesLimit: number | null;
    nearLimit: boolean;
    overLimit: boolean;
  };
  settings?: {
    currency: string;
    locale: string;
    timezone: string;
    dateOrder: string | null;
  } | null;
  /** Null when the product has no billing. */
  billing?: {
    status: "trialing" | "active" | "past_due" | "read_only" | "manual";
    planKey: string | null;
    readOnly: boolean;
    blockedReason: string | null;
    banner: {
      kind: "trial_ending" | "past_due" | "read_only" | "ending";
      until: string | null;
    } | null;
    trialEndsAt: string | null;
    periodEnd: string | null;
    graceEndsAt: string | null;
  } | null;
}

export type RunStatus =
  | "received"
  | "processing"
  | "ready_for_review"
  | "in_review"
  | "approved"
  | "exported"
  | "failed"
  | "cancelled";

export interface Run {
  id: string;
  status: RunStatus;
  stage: string | null;
  channel: string;
  packVersion: string;
  summary: Record<string, unknown> | null;
  runFlags: Flag[];
  failureReason: string | null;
  attempts: number;
  documentCount: number;
  pageCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  readyAt: string | null;
  firstOpenedAt: string | null;
  approvedAt: string | null;
  exportedAt: string | null;
  reviewSeconds: number;
  /** Email runs: who sent it and the subject (the raw message stays server-side). */
  intake: {
    from: string;
    fromName: string | null;
    subject: string | null;
    receivedAt: string;
    skippedAttachments: number;
  } | null;
}

export interface DocumentInfo {
  id: string;
  inputKind: string;
  filename: string;
  contentType: string;
  docType: string | null;
  pageCount: number | null;
  problems: Flag[];
}

export interface RunDetail {
  run: Run;
  items: Item[];
  documents: DocumentInfo[];
  extractions: { documentId: string; status: string; stats: unknown; model: string | null }[];
  canApprove: boolean;
}

export interface ReferenceRowInfo {
  id: string;
  rowNumber: number;
  key: string;
  data: Record<string, unknown>;
}

export interface ReferenceInfo {
  set: string;
  label: string;
  versions: {
    id: string;
    version: number;
    rowCount: number;
    errorCount: number;
    filename: string;
    importedBy: string;
    active: boolean;
    createdAt: string;
  }[];
  active: { id: string; version: number; rowCount: number } | null;
  rows: ReferenceRowInfo[];
}

export interface PreparedDoc {
  type: string;
  pageCount: number;
  pages?: { page: number; text: string; scanned: boolean }[];
  sheets?: { name: string; rows: { row: number; cells: string[] }[] }[];
  text?: string;
}

export interface UsageInfo {
  from: string;
  to: string;
  runs: number;
  pages: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
}

export type { FieldMeta, Flag, Item, SourceRef, UiManifest };
