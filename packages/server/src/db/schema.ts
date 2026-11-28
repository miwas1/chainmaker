import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/**
 * Product database schema (one D1 database per product). Every business table has `org_id`,
 * and only the org-scoped data layer (src/data.ts) queries these tables.
 * Times are ISO-8601 UTC strings; JSON columns hold validated objects.
 */

const id = () => text("id").primaryKey();
const orgId = () => text("org_id").notNull();
const createdAt = () => text("created_at").notNull();
const json = (name: string) => text(name, { mode: "json" });

export const referenceSets = sqliteTable(
  "reference_sets",
  {
    id: id(),
    orgId: orgId(),
    setName: text("set_name").notNull(),
    version: integer("version").notNull(),
    rowCount: integer("row_count").notNull(),
    errorCount: integer("error_count").notNull().default(0),
    filename: text("filename").notNull(),
    sourceKey: text("source_key").notNull(),
    importedBy: text("imported_by").notNull(),
    active: integer("active", { mode: "boolean" }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("reference_sets_org_set_version").on(t.orgId, t.setName, t.version),
    index("reference_sets_org_set_active").on(t.orgId, t.setName, t.active),
  ],
);

export const referenceRows = sqliteTable(
  "reference_rows",
  {
    id: id(),
    orgId: orgId(),
    setId: text("set_id").notNull(),
    setName: text("set_name").notNull(),
    rowNumber: integer("row_number").notNull(),
    key: text("key").notNull(),
    normKey: text("norm_key").notNull(),
    data: json("data").notNull(),
  },
  (t) => [index("reference_rows_org_set_norm").on(t.orgId, t.setId, t.normKey)],
);

export const runs = sqliteTable(
  "runs",
  {
    id: id(),
    orgId: orgId(),
    status: text("status").notNull(),
    stage: text("stage"),
    channel: text("channel").notNull(),
    packVersion: text("pack_version").notNull(),
    referenceVersions: json("reference_versions").notNull(),
    summary: json("summary"),
    runFlags: json("run_flags"),
    failureReason: text("failure_reason"),
    workflowId: text("workflow_id"),
    attempts: integer("attempts").notNull().default(1),
    documentCount: integer("document_count").notNull().default(0),
    pageCount: integer("page_count").notNull().default(0),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
    updatedAt: text("updated_at").notNull(),
    readyAt: text("ready_at"),
    firstOpenedAt: text("first_opened_at"),
    approvedAt: text("approved_at"),
    approvedBy: text("approved_by"),
    exportedAt: text("exported_at"),
    reviewSeconds: integer("review_seconds").notNull().default(0),
    /** Email runs: sender, subject, message ID, received time and the raw message's R2 key. */
    intake: json("intake"),
  },
  (t) => [index("runs_org_status_created").on(t.orgId, t.status, t.createdAt)],
);

export const documents = sqliteTable(
  "documents",
  {
    id: id(),
    orgId: orgId(),
    runId: text("run_id"),
    inputKind: text("input_kind").notNull(),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull(),
    docType: text("doc_type"),
    sha256: text("sha256").notNull(),
    size: integer("size").notNull(),
    pageCount: integer("page_count"),
    r2Key: text("r2_key").notNull(),
    preparedKey: text("prepared_key"),
    problems: json("problems"),
    createdAt: createdAt(),
  },
  (t) => [index("documents_org_run").on(t.orgId, t.runId)],
);

export const extractions = sqliteTable(
  "extractions",
  {
    id: id(),
    orgId: orgId(),
    runId: text("run_id").notNull(),
    documentId: text("document_id").notNull(),
    inputKind: text("input_kind").notNull(),
    status: text("status").notNull(),
    rawKey: text("raw_key"),
    verifiedKey: text("verified_key"),
    flags: json("flags"),
    stats: json("stats"),
    model: text("model"),
    callIds: json("call_ids"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("extractions_org_run_doc").on(t.orgId, t.runId, t.documentId)],
);

export const items = sqliteTable(
  "items",
  {
    id: id(),
    orgId: orgId(),
    runId: text("run_id").notNull(),
    kind: text("kind").notNull(),
    key: text("key").notNull(),
    position: integer("position").notNull(),
    data: json("data").notNull(),
    sources: json("sources").notNull(),
    fieldSources: json("field_sources").notNull(),
    flags: json("flags").notNull(),
    status: text("status").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [index("items_org_run_position").on(t.orgId, t.runId, t.position)],
);

export const corrections = sqliteTable(
  "corrections",
  {
    id: id(),
    orgId: orgId(),
    runId: text("run_id").notNull(),
    itemId: text("item_id").notNull(),
    path: text("path").notNull(),
    before: json("before"),
    after: json("after"),
    userId: text("user_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("corrections_org_run").on(t.orgId, t.runId)],
);

export const exportsTable = sqliteTable(
  "exports",
  {
    id: id(),
    orgId: orgId(),
    runId: text("run_id").notNull(),
    exportId: text("export_id").notNull(),
    format: text("format").notNull(),
    filename: text("filename").notNull(),
    r2Key: text("r2_key").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("exports_org_run").on(t.orgId, t.runId)],
);

export const llmCalls = sqliteTable(
  "llm_calls",
  {
    id: id(),
    orgId: orgId(),
    runId: text("run_id"),
    requestId: text("request_id").notNull(),
    step: text("step").notNull(),
    tier: text("tier").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    transport: text("transport").notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    costMicroUsd: integer("cost_micro_usd"),
    latencyMs: integer("latency_ms").notNull(),
    ok: integer("ok", { mode: "boolean" }).notNull(),
    errorKind: text("error_kind"),
    gatewayLogId: text("gateway_log_id"),
    fromCache: integer("from_cache", { mode: "boolean" }).notNull(),
    startedAt: text("started_at").notNull(),
  },
  (t) => [index("llm_calls_org_started").on(t.orgId, t.startedAt)],
);

export const auditLog = sqliteTable(
  "audit_log",
  {
    id: id(),
    orgId: orgId(),
    userId: text("user_id"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    /** IDs and counts only. Never document contents or extracted values. */
    detail: json("detail"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_log_org_created").on(t.orgId, t.createdAt)],
);

export const orgSettings = sqliteTable("org_settings", {
  orgId: text("org_id").primaryKey(),
  currency: text("currency").notNull(),
  locale: text("locale").notNull(),
  timezone: text("timezone").notNull(),
  dateOrder: text("date_order"),
  quotas: json("quotas"),
  gatewayLogPayloads: integer("gateway_log_payloads", { mode: "boolean" }).notNull().default(false),
  updatedAt: text("updated_at").notNull(),
});

/** Per-org adjustments to the UI manifest (section 10.4). Validated when served. */
export const uiOverrides = sqliteTable("ui_overrides", {
  orgId: text("org_id").primaryKey(),
  overrides: json("overrides").notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/** Fixed-window counters for rate limits on upload routes (auth routes use Better Auth's). */
export const rateLimits = sqliteTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: integer("window_start").notNull(),
  count: integer("count").notNull(),
});

/**
 * Email intake per org: the local part of its address (`<localPart>@<EMAIL_INTAKE_DOMAIN>`) and
 * the senders it accepts. The email handler resolves the org from the local part before any
 * org is known, through `resolveIntakeAddress` in the data layer.
 */
export const intakeAddresses = sqliteTable("intake_addresses", {
  orgId: text("org_id").primaryKey(),
  localPart: text("local_part").notNull().unique(),
  /** Exact addresses ("buyer@customer.com") or whole domains ("@customer.com"). */
  allowlist: json("allowlist").notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/** One row per org: plan, status, limits and period (docs/BUILD_SPEC.md, section 13.4). */
export const orgPlan = sqliteTable("org_plan", {
  orgId: text("org_id").primaryKey(),
  planKey: text("plan_key"),
  status: text("status").notNull(),
  limits: json("limits").notNull(),
  source: text("source").notNull(),
  provider: text("provider"),
  subscriptionRef: text("subscription_ref"),
  currency: text("currency"),
  periodEnd: text("period_end"),
  trialEndsAt: text("trial_ends_at"),
  graceEndsAt: text("grace_ends_at"),
  cancelAtPeriodEnd: integer("cancel_at_period_end", { mode: "boolean" }).notNull().default(false),
  readOnlyReason: text("read_only_reason"),
  note: text("note"),
  /** Notices already sent for the current state, so each goes out once. */
  noticesSent: json("notices_sent"),
  updatedAt: text("updated_at").notNull(),
});

/** Payments recorded for the org. Provider references only; never card details. */
export const payments = sqliteTable(
  "payments",
  {
    id: id(),
    orgId: orgId(),
    provider: text("provider").notNull(),
    reference: text("reference").notNull(),
    amountMinor: integer("amount_minor").notNull(),
    currency: text("currency").notNull(),
    kind: text("kind").notNull(),
    status: text("status").notNull(),
    paidAt: text("paid_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("payments_org_ref_kind").on(t.orgId, t.reference, t.kind, t.status),
    index("payments_org_paid").on(t.orgId, t.paidAt),
  ],
);

/** IDs of billing events already applied, so each is processed once. */
export const billingEvents = sqliteTable(
  "billing_events",
  {
    id: text("id").notNull(),
    orgId: orgId(),
    type: text("type").notNull(),
    appliedAt: text("applied_at").notNull(),
  },
  (t) => [uniqueIndex("billing_events_org_id").on(t.orgId, t.id)],
);

/** In-app replay sets (Phase 9): a customer's historical cases with the answers they keyed. */
export const evalSets = sqliteTable(
  "eval_sets",
  {
    id: id(),
    orgId: orgId(),
    name: text("name").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("eval_sets_org").on(t.orgId, t.createdAt)],
);

export const evalCases = sqliteTable(
  "eval_cases",
  {
    id: id(),
    orgId: orgId(),
    setId: text("set_id").notNull(),
    name: text("name").notNull(),
    /** Input files in R2: kind, filename, content type, key, size. */
    files: json("files").notNull(),
    /** The expected answer, validated against the product's scorer. */
    expected: json("expected").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("eval_cases_org_set").on(t.orgId, t.setId)],
);

export const evalResults = sqliteTable(
  "eval_results",
  {
    id: id(),
    orgId: orgId(),
    setId: text("set_id").notNull(),
    status: text("status").notNull(),
    mode: text("mode").notNull(),
    caseCount: integer("case_count").notNull(),
    passed: integer("passed", { mode: "boolean" }),
    /** Totals per bucket; the full report lives in R2. */
    totals: json("totals"),
    reportKey: text("report_key"),
    error: text("error"),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
    finishedAt: text("finished_at"),
  },
  (t) => [index("eval_results_org_set").on(t.orgId, t.setId, t.createdAt)],
);
