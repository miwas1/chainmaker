import type { OrgPlan, PaymentRecord } from "@kit/billing";
import type { Flag, Item, ReferenceRow } from "@kit/core";
import type { UsageRecord } from "@kit/llm";
import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as authSchema from "./db/auth-schema";
import * as schema from "./db/schema";

/** Storage bindings the data layer needs. Nothing outside this file touches D1 or R2. */
export interface Storage {
  DB: D1Database;
  FILES: R2Bucket;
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

export interface RunRecord {
  id: string;
  orgId: string;
  status: RunStatus;
  stage: string | null;
  channel: string;
  packVersion: string;
  referenceVersions: Record<string, { setId: string; version: number }>;
  summary: unknown;
  runFlags: Flag[];
  failureReason: string | null;
  workflowId: string | null;
  attempts: number;
  documentCount: number;
  pageCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  readyAt: string | null;
  firstOpenedAt: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
  exportedAt: string | null;
  reviewSeconds: number;
  intake: RunIntake | null;
}

/** Email metadata on a run. Addresses are the org's own correspondence; never logged. */
export interface RunIntake {
  from: string;
  fromName: string | null;
  to: string;
  subject: string | null;
  messageId: string | null;
  receivedAt: string;
  rawKey: string;
  skippedAttachments: number;
}

export interface EvalCaseFile {
  kind: string;
  filename: string;
  contentType: string;
  r2Key: string;
  size: number;
}

export interface IntakeSettings {
  localPart: string;
  allowlist: string[];
}

export interface DocumentRecord {
  id: string;
  runId: string | null;
  inputKind: string;
  filename: string;
  contentType: string;
  docType: string | null;
  sha256: string;
  size: number;
  pageCount: number | null;
  r2Key: string;
  preparedKey: string | null;
  problems: Flag[];
  createdAt: string;
}

export interface OrgSettings {
  currency: string;
  locale: string;
  timezone: string;
  dateOrder: "dmy" | "mdy" | "ymd" | null;
  gatewayLogPayloads: boolean;
  /** Per-period limits set by the operator (Phase 8 takes them from the org's plan). */
  quotas?: { runsPerPeriod?: number | null; pagesPerPeriod?: number | null } | null;
}

const D1_MAX_PARAMS = 100;
const now = () => new Date().toISOString();
const newId = () => crypto.randomUUID();

function chunk<T>(rows: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

function toRun(row: typeof schema.runs.$inferSelect): RunRecord {
  return {
    ...row,
    status: row.status as RunStatus,
    referenceVersions: (row.referenceVersions ?? {}) as RunRecord["referenceVersions"],
    runFlags: (row.runFlags ?? []) as Flag[],
    intake: (row.intake ?? null) as RunIntake | null,
  };
}

function toItem(row: typeof schema.items.$inferSelect): Item {
  return {
    id: row.id,
    kind: row.kind,
    key: row.key,
    data: row.data,
    sources: row.sources as Item["sources"],
    fieldSources: row.fieldSources as Item["fieldSources"],
    flags: row.flags as Flag[],
    status: row.status as Item["status"],
  };
}

function toDocument(row: typeof schema.documents.$inferSelect): DocumentRecord {
  const { orgId: _org, ...rest } = row;
  return { ...rest, problems: (row.problems ?? []) as Flag[] };
}

/**
 * The org-scoped data layer. Created per request (or per Workflow step) from the
 * authenticated org; adds `org_id` to every query and `org/{orgId}/` to every R2 key.
 */
export function createOrgData(storage: Storage, orgId: string) {
  if (!orgId) throw new Error("orgId is required");
  const db = drizzle(storage.DB, { schema });
  const prefix = `org/${orgId}/`;
  const t = schema;

  const files = {
    key: (path: string) => `${prefix}${path.replace(/^\/+/, "")}`,
    async put(path: string, body: Uint8Array | string, contentType: string): Promise<string> {
      const key = files.key(path);
      await storage.FILES.put(key, body, { httpMetadata: { contentType } });
      return key;
    },
    /** Reads only keys inside this org's prefix. */
    async get(key: string): Promise<R2ObjectBody | null> {
      if (!key.startsWith(prefix)) return null;
      return storage.FILES.get(key);
    },
    async getBytes(key: string): Promise<Uint8Array | null> {
      const obj = await files.get(key);
      return obj ? new Uint8Array(await obj.arrayBuffer()) : null;
    },
    async getJson<T>(key: string): Promise<T | null> {
      const obj = await files.get(key);
      return obj ? ((await obj.json()) as T) : null;
    },
  };

  return {
    orgId,
    files,

    settings: {
      async get(): Promise<OrgSettings | null> {
        const row = await db.query.orgSettings.findFirst({ where: eq(t.orgSettings.orgId, orgId) });
        if (!row) return null;
        return {
          currency: row.currency,
          locale: row.locale,
          timezone: row.timezone,
          dateOrder: (row.dateOrder ?? null) as OrgSettings["dateOrder"],
          gatewayLogPayloads: row.gatewayLogPayloads,
          quotas: (row.quotas ?? null) as OrgSettings["quotas"],
        };
      },
      async upsert(settings: OrgSettings): Promise<void> {
        const values = { orgId, ...settings, updatedAt: now() };
        await db
          .insert(t.orgSettings)
          .values(values)
          .onConflictDoUpdate({ target: t.orgSettings.orgId, set: values });
      },
    },

    reference: {
      async listSets(setName: string) {
        return db
          .select()
          .from(t.referenceSets)
          .where(and(eq(t.referenceSets.orgId, orgId), eq(t.referenceSets.setName, setName)))
          .orderBy(desc(t.referenceSets.version));
      },
      async activeSet(setName: string) {
        const [row] = await db
          .select()
          .from(t.referenceSets)
          .where(
            and(
              eq(t.referenceSets.orgId, orgId),
              eq(t.referenceSets.setName, setName),
              eq(t.referenceSets.active, true),
            ),
          )
          .limit(1);
        return row ?? null;
      },
      /** Imports a new version and makes it the active one. */
      async createVersion(args: {
        setName: string;
        filename: string;
        sourceKey: string;
        importedBy: string;
        rows: { rowNumber: number; key: string; normKey: string; data: unknown }[];
        errorCount: number;
      }) {
        const [latest] = await db
          .select({ version: t.referenceSets.version })
          .from(t.referenceSets)
          .where(and(eq(t.referenceSets.orgId, orgId), eq(t.referenceSets.setName, args.setName)))
          .orderBy(desc(t.referenceSets.version))
          .limit(1);
        const setId = newId();
        const version = (latest?.version ?? 0) + 1;
        const perInsert = Math.floor(D1_MAX_PARAMS / 8);
        const rowInserts = chunk(args.rows, perInsert).map((group) =>
          db.insert(t.referenceRows).values(
            group.map((r) => ({
              id: newId(),
              orgId,
              setId,
              setName: args.setName,
              rowNumber: r.rowNumber,
              key: r.key,
              normKey: r.normKey,
              data: r.data,
            })),
          ),
        );
        // Rows first, then switch the active version, so a failed import never leaves an empty active set.
        for (const group of chunk(rowInserts, 50)) {
          const [first, ...rest] = group;
          if (first) await db.batch([first, ...rest]);
        }
        await db.batch([
          db
            .update(t.referenceSets)
            .set({ active: false })
            .where(
              and(eq(t.referenceSets.orgId, orgId), eq(t.referenceSets.setName, args.setName)),
            ),
          db.insert(t.referenceSets).values({
            id: setId,
            orgId,
            setName: args.setName,
            version,
            rowCount: args.rows.length,
            errorCount: args.errorCount,
            filename: args.filename,
            sourceKey: args.sourceKey,
            importedBy: args.importedBy,
            active: true,
            createdAt: now(),
          }),
        ]);
        return { setId, version };
      },
      async rows(
        setId: string,
        opts: { limit?: number; offset?: number } = {},
      ): Promise<ReferenceRow<unknown>[]> {
        let query = db
          .select()
          .from(t.referenceRows)
          .where(and(eq(t.referenceRows.orgId, orgId), eq(t.referenceRows.setId, setId)))
          .orderBy(asc(t.referenceRows.rowNumber))
          .$dynamic();
        if (opts.limit !== undefined) query = query.limit(opts.limit).offset(opts.offset ?? 0);
        const rows = await query;
        return rows.map((r) => ({
          id: r.id,
          rowNumber: r.rowNumber,
          key: r.key,
          normKey: r.normKey,
          data: r.data,
        }));
      },
      async row(rowId: string) {
        const [r] = await db
          .select()
          .from(t.referenceRows)
          .where(and(eq(t.referenceRows.orgId, orgId), eq(t.referenceRows.id, rowId)))
          .limit(1);
        return r ?? null;
      },
      /**
       * Upserts rows by key into a new version of the set (copying the active version) and makes
       * it active. Used by a pack's `learn` hook after an approval. Returns null when the set has
       * no active version.
       */
      async learn(args: {
        setName: string;
        rows: { key: string; normKey: string; data: unknown }[];
        learnedBy: string;
        runId: string;
      }): Promise<{ setId: string; version: number; added: number; updated: number } | null> {
        const active = await this.activeSet(args.setName);
        if (!active) return null;
        const current = await this.rows(active.id);
        const byKey = new Map(current.map((r) => [r.normKey, r]));
        let nextRow = current.reduce((n, r) => Math.max(n, r.rowNumber), 0) + 1;
        let added = 0;
        let updated = 0;
        for (const row of args.rows) {
          const existing = byKey.get(row.normKey);
          if (existing) {
            if (JSON.stringify(existing.data) === JSON.stringify(row.data)) continue;
            byKey.set(row.normKey, { ...existing, key: row.key, data: row.data });
            updated++;
          } else {
            byKey.set(row.normKey, { id: "", rowNumber: nextRow++, ...row });
            added++;
          }
        }
        if (added === 0 && updated === 0)
          return { setId: active.id, version: active.version, added, updated };
        const { setId, version } = await this.createVersion({
          setName: args.setName,
          filename: `Learned from review of run ${args.runId}`,
          sourceKey: active.sourceKey,
          importedBy: args.learnedBy,
          rows: [...byKey.values()].sort((a, b) => a.rowNumber - b.rowNumber),
          errorCount: 0,
        });
        return { setId, version, added, updated };
      },
      async countRows(setId: string): Promise<number> {
        const [r] = await db
          .select({ n: sql<number>`count(*)` })
          .from(t.referenceRows)
          .where(and(eq(t.referenceRows.orgId, orgId), eq(t.referenceRows.setId, setId)));
        return r?.n ?? 0;
      },
    },

    runs: {
      async create(args: {
        channel: string;
        packVersion: string;
        referenceVersions: RunRecord["referenceVersions"];
        createdBy: string;
        documentCount: number;
        /** Lets the caller store files under the run's key before the row exists. */
        id?: string;
        intake?: RunIntake;
      }): Promise<RunRecord> {
        const ts = now();
        const [row] = await db
          .insert(t.runs)
          .values({
            id: args.id ?? newId(),
            orgId,
            status: "received",
            channel: args.channel,
            intake: args.intake ?? null,
            packVersion: args.packVersion,
            referenceVersions: args.referenceVersions,
            createdBy: args.createdBy,
            documentCount: args.documentCount,
            createdAt: ts,
            updatedAt: ts,
          })
          .returning();
        if (!row) throw new Error("run insert failed");
        return toRun(row);
      },
      async get(id: string): Promise<RunRecord | null> {
        const [row] = await db
          .select()
          .from(t.runs)
          .where(and(eq(t.runs.orgId, orgId), eq(t.runs.id, id)))
          .limit(1);
        return row ? toRun(row) : null;
      },
      async list(opts: { status?: RunStatus; limit?: number } = {}): Promise<RunRecord[]> {
        const where = opts.status
          ? and(eq(t.runs.orgId, orgId), eq(t.runs.status, opts.status))
          : eq(t.runs.orgId, orgId);
        const rows = await db
          .select()
          .from(t.runs)
          .where(where)
          .orderBy(desc(t.runs.createdAt))
          .limit(opts.limit ?? 50);
        return rows.map(toRun);
      },
      async update(
        id: string,
        patch: Partial<Omit<RunRecord, "id" | "orgId" | "createdAt">>,
      ): Promise<void> {
        await db
          .update(t.runs)
          .set({ ...patch, updatedAt: now() })
          .where(and(eq(t.runs.orgId, orgId), eq(t.runs.id, id)));
      },
      async addReviewSeconds(id: string, seconds: number): Promise<void> {
        await db
          .update(t.runs)
          .set({ reviewSeconds: sql`${t.runs.reviewSeconds} + ${seconds}`, updatedAt: now() })
          .where(and(eq(t.runs.orgId, orgId), eq(t.runs.id, id)));
      },
      async countSince(from: string, to: string) {
        const [r] = await db
          .select({
            runs: sql<number>`count(*)`,
            pages: sql<number>`coalesce(sum(${t.runs.pageCount}), 0)`,
          })
          .from(t.runs)
          .where(
            and(eq(t.runs.orgId, orgId), gte(t.runs.createdAt, from), lte(t.runs.createdAt, to)),
          );
        return { runs: r?.runs ?? 0, pages: r?.pages ?? 0 };
      },
    },

    documents: {
      async create(
        doc: Omit<
          DocumentRecord,
          "id" | "createdAt" | "problems" | "preparedKey" | "pageCount" | "docType"
        > & { id?: string },
      ): Promise<DocumentRecord> {
        const [row] = await db
          .insert(t.documents)
          .values({ ...doc, id: doc.id ?? newId(), orgId, createdAt: now(), problems: [] })
          .returning();
        if (!row) throw new Error("document insert failed");
        return toDocument(row);
      },
      async get(id: string): Promise<DocumentRecord | null> {
        const [row] = await db
          .select()
          .from(t.documents)
          .where(and(eq(t.documents.orgId, orgId), eq(t.documents.id, id)))
          .limit(1);
        return row ? toDocument(row) : null;
      },
      async listByRun(runId: string): Promise<DocumentRecord[]> {
        const rows = await db
          .select()
          .from(t.documents)
          .where(and(eq(t.documents.orgId, orgId), eq(t.documents.runId, runId)))
          .orderBy(asc(t.documents.createdAt), asc(t.documents.filename));
        return rows.map(toDocument);
      },
      async update(
        id: string,
        patch: Partial<Pick<DocumentRecord, "docType" | "pageCount" | "preparedKey" | "problems">>,
      ): Promise<void> {
        await db
          .update(t.documents)
          .set(patch)
          .where(and(eq(t.documents.orgId, orgId), eq(t.documents.id, id)));
      },
    },

    extractions: {
      async upsert(e: {
        runId: string;
        documentId: string;
        inputKind: string;
        status: string;
        rawKey: string | null;
        verifiedKey: string | null;
        flags: Flag[];
        stats: unknown;
        model: string | null;
        callIds: string[];
      }): Promise<void> {
        const values = { id: newId(), orgId, ...e, createdAt: now() };
        await db
          .insert(t.extractions)
          .values(values)
          .onConflictDoUpdate({
            target: [t.extractions.orgId, t.extractions.runId, t.extractions.documentId],
            set: {
              status: e.status,
              rawKey: e.rawKey,
              verifiedKey: e.verifiedKey,
              flags: e.flags,
              stats: e.stats,
              model: e.model,
              callIds: e.callIds,
            },
          });
      },
      async listByRun(runId: string) {
        return db
          .select()
          .from(t.extractions)
          .where(and(eq(t.extractions.orgId, orgId), eq(t.extractions.runId, runId)));
      },
    },

    items: {
      async replaceForRun(runId: string, items: Item[]): Promise<void> {
        const ts = now();
        const del = db
          .delete(t.items)
          .where(and(eq(t.items.orgId, orgId), eq(t.items.runId, runId)));
        const perInsert = Math.floor(D1_MAX_PARAMS / 12);
        const inserts = chunk(
          items.map((item, position) => ({ item, position })),
          perInsert,
        ).map((group) =>
          db.insert(t.items).values(
            group.map(({ item, position }) => ({
              id: item.id,
              orgId,
              runId,
              kind: item.kind,
              key: item.key,
              position,
              data: item.data,
              sources: item.sources,
              fieldSources: item.fieldSources,
              flags: item.flags,
              status: item.status,
              updatedAt: ts,
            })),
          ),
        );
        await db.batch([del, ...inserts]);
      },
      async listByRun(runId: string): Promise<Item[]> {
        const rows = await db
          .select()
          .from(t.items)
          .where(and(eq(t.items.orgId, orgId), eq(t.items.runId, runId)))
          .orderBy(asc(t.items.position));
        return rows.map(toItem);
      },
      async get(runId: string, itemId: string): Promise<Item | null> {
        const [row] = await db
          .select()
          .from(t.items)
          .where(and(eq(t.items.orgId, orgId), eq(t.items.runId, runId), eq(t.items.id, itemId)))
          .limit(1);
        return row ? toItem(row) : null;
      },
      async update(
        runId: string,
        itemId: string,
        patch: Partial<Pick<Item, "data" | "flags" | "status">>,
      ): Promise<void> {
        await db
          .update(t.items)
          .set({ ...patch, updatedAt: now() })
          .where(and(eq(t.items.orgId, orgId), eq(t.items.runId, runId), eq(t.items.id, itemId)));
      },
      async setStatus(runId: string, itemIds: string[], status: Item["status"]): Promise<void> {
        for (const ids of chunk(itemIds, 80)) {
          await db
            .update(t.items)
            .set({ status, updatedAt: now() })
            .where(
              and(eq(t.items.orgId, orgId), eq(t.items.runId, runId), inArray(t.items.id, ids)),
            );
        }
      },
    },

    corrections: {
      async add(c: {
        runId: string;
        itemId: string;
        path: string;
        before: unknown;
        after: unknown;
        userId: string;
      }): Promise<void> {
        await db.insert(t.corrections).values({ id: newId(), orgId, ...c, createdAt: now() });
      },
      async listByRun(runId: string) {
        return db
          .select()
          .from(t.corrections)
          .where(and(eq(t.corrections.orgId, orgId), eq(t.corrections.runId, runId)))
          .orderBy(asc(t.corrections.createdAt));
      },
    },

    exports: {
      async create(e: {
        runId: string;
        exportId: string;
        format: string;
        filename: string;
        r2Key: string;
        createdBy: string;
      }) {
        const [row] = await db
          .insert(t.exportsTable)
          .values({ id: newId(), orgId, ...e, createdAt: now() })
          .returning();
        if (!row) throw new Error("export insert failed");
        return row;
      },
      async get(id: string) {
        const [row] = await db
          .select()
          .from(t.exportsTable)
          .where(and(eq(t.exportsTable.orgId, orgId), eq(t.exportsTable.id, id)))
          .limit(1);
        return row ?? null;
      },
    },

    llmCalls: {
      async record(r: UsageRecord): Promise<void> {
        await db.insert(t.llmCalls).values({
          id: r.callId,
          orgId,
          runId: r.runId ?? null,
          requestId: r.requestId,
          step: r.step,
          tier: r.tier,
          provider: r.provider,
          model: r.model,
          transport: r.transport,
          inputTokens: r.inputTokens,
          outputTokens: r.outputTokens,
          costMicroUsd: r.costMicroUsd,
          latencyMs: r.latencyMs,
          ok: r.ok,
          errorKind: r.errorKind ?? null,
          gatewayLogId: r.gatewayLogId ?? null,
          fromCache: r.fromCache,
          startedAt: r.startedAt,
        });
      },
      async usage(from: string, to: string) {
        const [r] = await db
          .select({
            calls: sql<number>`count(*)`,
            inputTokens: sql<number>`coalesce(sum(${t.llmCalls.inputTokens}), 0)`,
            outputTokens: sql<number>`coalesce(sum(${t.llmCalls.outputTokens}), 0)`,
            costMicroUsd: sql<number>`coalesce(sum(${t.llmCalls.costMicroUsd}), 0)`,
          })
          .from(t.llmCalls)
          .where(
            and(
              eq(t.llmCalls.orgId, orgId),
              gte(t.llmCalls.startedAt, from),
              lte(t.llmCalls.startedAt, to),
            ),
          );
        return {
          calls: r?.calls ?? 0,
          inputTokens: r?.inputTokens ?? 0,
          outputTokens: r?.outputTokens ?? 0,
          costMicroUsd: r?.costMicroUsd ?? 0,
        };
      },
    },

    billing: {
      async get(): Promise<(OrgPlan & { noticesSent: string[] }) | null> {
        const [row] = await db.select().from(t.orgPlan).where(eq(t.orgPlan.orgId, orgId)).limit(1);
        if (!row) return null;
        const { orgId: _o, updatedAt: _u, noticesSent, ...rest } = row;
        return {
          ...rest,
          status: rest.status as OrgPlan["status"],
          limits: (rest.limits ?? {}) as OrgPlan["limits"],
          source: rest.source as OrgPlan["source"],
          provider: rest.provider as OrgPlan["provider"],
          readOnlyReason: rest.readOnlyReason as OrgPlan["readOnlyReason"],
          noticesSent: (noticesSent ?? []) as string[],
        };
      },
      async put(plan: OrgPlan, noticesSent: string[] = []): Promise<void> {
        const values = { orgId, ...plan, noticesSent, updatedAt: now() };
        await db
          .insert(t.orgPlan)
          .values(values)
          .onConflictDoUpdate({ target: t.orgPlan.orgId, set: values });
      },
      /** Records a payment once (same reference, kind and status → no second row). */
      async recordPayment(p: PaymentRecord): Promise<void> {
        await db
          .insert(t.payments)
          .values({ id: newId(), orgId, ...p, createdAt: now() })
          .onConflictDoNothing();
      },
      async payments(limit = 50) {
        const rows = await db
          .select()
          .from(t.payments)
          .where(eq(t.payments.orgId, orgId))
          .orderBy(desc(t.payments.paidAt))
          .limit(limit);
        return rows.map(({ orgId: _o, ...r }) => r);
      },
      /** True the first time an event ID is seen for this org; false for a repeat. */
      async markEventApplied(eventId: string, type: string): Promise<boolean> {
        const rows = await db
          .insert(t.billingEvents)
          .values({ id: eventId, orgId, type, appliedAt: now() })
          .onConflictDoNothing()
          .returning({ id: t.billingEvents.id });
        return rows.length > 0;
      },
    },

    evals: {
      async createSet(name: string, createdBy: string) {
        const [row] = await db
          .insert(t.evalSets)
          .values({ id: newId(), orgId, name, createdBy, createdAt: now() })
          .returning();
        if (!row) throw new Error("eval set insert failed");
        return row;
      },
      async listSets() {
        return db
          .select()
          .from(t.evalSets)
          .where(eq(t.evalSets.orgId, orgId))
          .orderBy(desc(t.evalSets.createdAt));
      },
      async getSet(id: string) {
        const [row] = await db
          .select()
          .from(t.evalSets)
          .where(and(eq(t.evalSets.orgId, orgId), eq(t.evalSets.id, id)))
          .limit(1);
        return row ?? null;
      },
      async addCase(c: { setId: string; name: string; files: EvalCaseFile[]; expected: unknown }) {
        const [row] = await db
          .insert(t.evalCases)
          .values({ id: newId(), orgId, ...c, createdAt: now() })
          .returning();
        if (!row) throw new Error("eval case insert failed");
        return row;
      },
      async listCases(setId: string) {
        const rows = await db
          .select()
          .from(t.evalCases)
          .where(and(eq(t.evalCases.orgId, orgId), eq(t.evalCases.setId, setId)))
          .orderBy(asc(t.evalCases.createdAt));
        return rows.map((r) => ({ ...r, files: r.files as EvalCaseFile[] }));
      },
      async deleteCase(setId: string, caseId: string) {
        await db
          .delete(t.evalCases)
          .where(
            and(
              eq(t.evalCases.orgId, orgId),
              eq(t.evalCases.setId, setId),
              eq(t.evalCases.id, caseId),
            ),
          );
      },
      async createResult(r: { setId: string; mode: string; caseCount: number; createdBy: string }) {
        const [row] = await db
          .insert(t.evalResults)
          .values({ id: newId(), orgId, status: "queued", ...r, createdAt: now() })
          .returning();
        if (!row) throw new Error("eval result insert failed");
        return row;
      },
      async updateResult(
        id: string,
        patch: Partial<
          Pick<
            typeof t.evalResults.$inferSelect,
            "status" | "passed" | "totals" | "reportKey" | "error" | "finishedAt"
          >
        >,
      ) {
        await db
          .update(t.evalResults)
          .set(patch)
          .where(and(eq(t.evalResults.orgId, orgId), eq(t.evalResults.id, id)));
      },
      async getResult(id: string) {
        const [row] = await db
          .select()
          .from(t.evalResults)
          .where(and(eq(t.evalResults.orgId, orgId), eq(t.evalResults.id, id)))
          .limit(1);
        return row ?? null;
      },
      async listResults(setId: string) {
        return db
          .select()
          .from(t.evalResults)
          .where(and(eq(t.evalResults.orgId, orgId), eq(t.evalResults.setId, setId)))
          .orderBy(desc(t.evalResults.createdAt))
          .limit(20);
      },
    },

    members: {
      /** Email addresses of the org's owners, for billing notices. */
      async ownerEmails(): Promise<string[]> {
        const rows = await db
          .select({ email: authSchema.user.email })
          .from(authSchema.member)
          .innerJoin(authSchema.user, eq(authSchema.member.userId, authSchema.user.id))
          .where(
            and(eq(authSchema.member.organizationId, orgId), eq(authSchema.member.role, "owner")),
          );
        return rows.map((r) => r.email);
      },
      /** Members plus pending invitations, for the plan's seat limit. */
      async seatsUsed(): Promise<number> {
        const [m] = await db
          .select({ n: sql<number>`count(*)` })
          .from(authSchema.member)
          .where(eq(authSchema.member.organizationId, orgId));
        const [i] = await db
          .select({ n: sql<number>`count(*)` })
          .from(authSchema.invitation)
          .where(
            and(
              eq(authSchema.invitation.organizationId, orgId),
              eq(authSchema.invitation.status, "pending"),
            ),
          );
        return (m?.n ?? 0) + (i?.n ?? 0);
      },
    },

    intake: {
      async get(): Promise<IntakeSettings | null> {
        const [row] = await db
          .select()
          .from(t.intakeAddresses)
          .where(eq(t.intakeAddresses.orgId, orgId))
          .limit(1);
        return row
          ? { localPart: row.localPart, allowlist: (row.allowlist ?? []) as string[] }
          : null;
      },
      async put(settings: IntakeSettings, userId: string): Promise<void> {
        const values = { orgId, ...settings, updatedBy: userId, updatedAt: now() };
        await db
          .insert(t.intakeAddresses)
          .values(values)
          .onConflictDoUpdate({ target: t.intakeAddresses.orgId, set: values });
      },
    },

    uiOverrides: {
      async get(): Promise<unknown | null> {
        const [row] = await db
          .select()
          .from(t.uiOverrides)
          .where(eq(t.uiOverrides.orgId, orgId))
          .limit(1);
        return row?.overrides ?? null;
      },
      async put(overrides: unknown, userId: string): Promise<void> {
        const values = { orgId, overrides, updatedBy: userId, updatedAt: now() };
        await db
          .insert(t.uiOverrides)
          .values(values)
          .onConflictDoUpdate({ target: t.uiOverrides.orgId, set: values });
      },
    },

    limits: {
      /** Fixed-window counter. Returns false when this hit exceeds `max` in the window. */
      async hit(name: string, windowSeconds: number, max: number): Promise<boolean> {
        const key = `${orgId}:${name}`;
        const windowStart = Math.floor(Date.now() / 1000 / windowSeconds) * windowSeconds;
        const [row] = await db
          .insert(t.rateLimits)
          .values({ key, windowStart, count: 1 })
          .onConflictDoUpdate({
            target: t.rateLimits.key,
            set: {
              count: sql`case when ${t.rateLimits.windowStart} = ${windowStart} then ${t.rateLimits.count} + 1 else 1 end`,
              windowStart,
            },
          })
          .returning({ count: t.rateLimits.count });
        return (row?.count ?? 1) <= max;
      },
    },

    audit: {
      /** Append-only. `detail` carries IDs and counts only. */
      async write(entry: {
        userId: string | null;
        action: string;
        targetType?: string;
        targetId?: string;
        detail?: Record<string, unknown>;
      }): Promise<void> {
        await db.insert(t.auditLog).values({
          id: newId(),
          orgId,
          userId: entry.userId,
          action: entry.action,
          targetType: entry.targetType ?? null,
          targetId: entry.targetId ?? null,
          detail: entry.detail ?? null,
          createdAt: now(),
        });
      },
      async list(limit = 100) {
        return db
          .select()
          .from(t.auditLog)
          .where(eq(t.auditLog.orgId, orgId))
          .orderBy(desc(t.auditLog.createdAt))
          .limit(limit);
      },
    },
  };
}

export type OrgData = ReturnType<typeof createOrgData>;

/**
 * The email handler's only lookup before an org is known (like resolving a session): maps an
 * intake address's local part to its org ID and nothing else. Everything after this goes
 * through `createOrgData` for that org.
 */
export async function resolveIntakeAddress(
  storage: Storage,
  localPart: string,
): Promise<string | null> {
  const db = drizzle(storage.DB, { schema });
  const [row] = await db
    .select({ orgId: schema.intakeAddresses.orgId })
    .from(schema.intakeAddresses)
    .where(eq(schema.intakeAddresses.localPart, localPart.toLowerCase()))
    .limit(1);
  return row?.orgId ?? null;
}

/** Org ID used for audit entries that belong to no org (mail to an unknown intake address). */
export const SYSTEM_AUDIT_ORG = "_system";

/** Audit entries with no org, readable only by the operator (tools/admin). */
export function systemAudit(storage: Storage) {
  return createOrgData(storage, SYSTEM_AUDIT_ORG).audit;
}

/**
 * Org IDs with a billing plan, for the daily billing job (IDs only; each org's plan is then
 * read through `createOrgData`).
 */
export async function listBillingOrgs(storage: Storage): Promise<string[]> {
  const db = drizzle(storage.DB, { schema });
  const rows = await db.select({ orgId: schema.orgPlan.orgId }).from(schema.orgPlan);
  return rows.map((r) => r.orgId);
}
