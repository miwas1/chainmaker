import { safeEqual } from "@kit/billing";
import {
  type AnyPack,
  applyUiOverrides,
  describeFields,
  exportColumns,
  type Flag,
  getPath,
  hasUnresolvedBlock,
  humanize,
  type Item,
  manifestProblems,
  normalizeKey,
  type ProductConfig,
  setPath,
  UiOverridesSchema,
} from "@kit/core";
import { type ReplayReport, renderHtmlReport, type Scorer } from "@kit/evals";
import { exportableItems, renderExport } from "@kit/exports";
import { detectDocType, importReference, prepareDocument } from "@kit/pipeline";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { type Auth, createAuth } from "./auth/auth";
import { type Identity, organizationName, type Role, sessionIdentity } from "./auth/identity";
import { cloudflareMailer, consoleMailer, type Mailer } from "./auth/mailer";
import { type Billing, createBilling } from "./billing";
import { createOrgData, type IntakeSettings, type OrgData, type RunRecord } from "./data";
import type { KitEnv } from "./env";
import { createLogger } from "./logger";
import { activeReferenceVersions, quotaStatus, type RunFile, startRun } from "./runs";
import { checkSettings, loadReference, runInfo } from "./stages";

export type { Identity, Role };

export type ResolveIdentity = (
  c: Context<{ Bindings: KitEnv }>,
) => Promise<Identity | null> | Identity | null;

export interface ApiOptions {
  config: ProductConfig;
  /** Replaces session sign-in (tests). By default: session, then the localhost dev identity. */
  resolveIdentity?: ResolveIdentity;
  /** Outbound mail. Default: Cloudflare Email Service when EMAIL is bound, else the console. */
  mailer?: (env: KitEnv) => Mailer;
  /** Largest accepted upload per file, in bytes. Default 25 MiB. */
  maxUploadBytes?: number;
  /** Product billing (created from the config when omitted). */
  billing?: Billing;
  /** Enables in-app replay sets. */
  scorer?: Scorer;
}

type Vars = { identity: Identity; data: OrgData };
type AppEnv = { Bindings: KitEnv; Variables: Vars };

export const DEV_IDENTITY: Identity = {
  userId: "user_dev",
  orgId: "org_dev",
  role: "owner",
  email: "dev@localhost",
  name: "Developer",
};

/** Phase 2 identity: the seeded development org, only when DEV_AUTH is "true" on localhost. */
export const devIdentity: ResolveIdentity = (c) => {
  if (c.env.DEV_AUTH !== "true") return null;
  // Defence in depth: the development sign-in only ever works on a local host.
  const host = new URL(c.req.url).hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" ? DEV_IDENTITY : null;
};

const REVIEWABLE = new Set(["ready_for_review", "in_review"]);
const ROLE_RANK: Record<Role, number> = { viewer: 0, reviewer: 1, owner: 2 };

function jsonError(
  c: Context,
  status: 400 | 401 | 402 | 403 | 404 | 409 | 413 | 422 | 429 | 503,
  error: string,
  message: string,
) {
  return c.json({ error, message }, status);
}

const ItemPatch = z
  .object({
    set: z.record(z.string(), z.unknown()).optional(),
    status: z.enum(["approved", "rejected", "proposed"]).optional(),
    resolveFlags: z.array(z.number().int().nonnegative()).optional(),
    note: z.string().max(500).optional(),
  })
  .strict();

const BulkAction = z.object({
  action: z.enum(["approve", "reject"]),
  itemIds: z.array(z.string()).optional(),
  /** Approve every item without unresolved review/block flags. */
  unflaggedOnly: z.boolean().optional(),
});

function runView(run: RunRecord) {
  const { orgId: _org, workflowId: _wf, intake, ...rest } = run;
  if (!intake) return { ...rest, intake: null };
  const { rawKey: _raw, ...shown } = intake;
  return { ...rest, intake: shown };
}

/**
 * The manifest served to a user: the pack's manifest with nav entries their role may not see
 * removed. Per-org overrides are merged here from Phase 5.
 */
export function resolveManifest(
  pack: AnyPack,
  role: Role,
  overrides?: unknown,
  onInvalid?: (problems: string[]) => void,
) {
  let manifest = structuredClone(pack.ui);
  if (overrides) {
    const parsed = UiOverridesSchema.safeParse(overrides);
    const candidate = parsed.success ? applyUiOverrides(manifest, parsed.data) : null;
    const problems =
      parsed.success && candidate
        ? manifestProblems(candidate, {
            inputs: Object.keys(pack.inputs),
            reference: Object.keys(pack.reference),
            kinds: pack.result.kinds,
            itemSchema: pack.result.itemSchema,
            summarySchema: pack.result.summarySchema,
          })
        : parsed.success
          ? []
          : parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    if (candidate && problems.length === 0) manifest = candidate;
    else onInvalid?.(problems);
  }
  manifest.nav = manifest.nav.filter((n) => !n.roles || n.roles.includes(role));
  return manifest;
}

const SettingsPatch = z
  .object({
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    locale: z.string().min(2).max(20).optional(),
    timezone: z
      .string()
      .refine((tz) => {
        try {
          new Intl.DateTimeFormat("en", { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      }, "unknown time zone")
      .optional(),
    dateOrder: z.enum(["dmy", "mdy", "ymd"]).nullable().optional(),
    gatewayLogPayloads: z.boolean().optional(),
  })
  .strict();

/** Comparison-sheet layout for XLSX exports, from the manifest's compare panel. */
/** Products with plans get a Billing page for owners without declaring it in the manifest. */
function withBillingNav<M extends { nav: { view: string; label?: string; roles?: Role[] }[] }>(
  manifest: M,
  show: boolean,
  replay = false,
): M {
  if (replay && !manifest.nav.some((n) => n.view === "replay"))
    manifest = {
      ...manifest,
      nav: [
        ...manifest.nav,
        { view: "replay" as const, label: "Replay sets", roles: ["owner" as Role] },
      ],
    };
  if (!show || manifest.nav.some((n) => n.view === "billing")) return manifest;
  return {
    ...manifest,
    nav: [
      ...manifest.nav,
      { view: "billing" as const, label: "Billing", roles: ["owner" as Role] },
    ],
  };
}

export function pivotFor(pack: AnyPack) {
  const panel = pack.ui.views.review.panels.find((p) => p.type === "compare");
  if (!panel || panel.type !== "compare") return undefined;
  const at = (path: string) => (path === "kind" || path === "status" ? path : `data.${path}`);
  const label = (path: string) => pack.ui.fields[path]?.label ?? humanize(path);
  return {
    rows: at(panel.rows),
    columns: at(panel.columns),
    value: at(panel.value),
    groupBy: panel.groupBy ? at(panel.groupBy) : undefined,
    labels: { [at(panel.rows)]: label(panel.rows) },
  };
}

/** Builds the `/api` routes for a pack. All routes are org-scoped and validated. */
export function createApi(pack: AnyPack, options: ApiOptions) {
  const productName = options.config.name;
  const productSlug = options.config.slug;
  const mailerFor =
    options.mailer ??
    ((env: KitEnv) =>
      env.EMAIL && env.MAIL_FROM
        ? cloudflareMailer(env.EMAIL, env.MAIL_FROM, productName)
        : consoleMailer());
  const authCache = new WeakMap<object, Auth>();
  const authFor = (env: KitEnv): Auth => {
    let auth = authCache.get(env.DB);
    if (!auth) {
      auth = createAuth(env, { config: options.config, mailer: mailerFor(env) });
      authCache.set(env.DB, auth);
    }
    return auth;
  };
  const maxUpload = options.maxUploadBytes ?? 25 * 1024 * 1024;
  const log = createLogger({ product: productSlug });
  const billing = options.billing ?? createBilling(options.config, { mailerFor, log });
  const app = new Hono<AppEnv>();

  app.get("/health", (c) => c.json({ ok: true as const, product: productSlug }));

  // Better Auth: sign-up, sign-in, sessions, organisations, members and invitations.
  // Inviting needs an entitled plan with a free seat (docs/BUILD_SPEC.md, section 13.4).
  app.post("/auth/organization/invite-member", async (c) => {
    if (billing.enabled) {
      const session = await sessionIdentity(authFor(c.env), c.env, c);
      if (session.kind === "member") {
        const reason = await billing.blockedReason(
          c.env,
          createOrgData(c.env, session.identity.orgId),
          "invite",
        );
        if (reason) return jsonError(c, 402, "plan_required", reason);
      }
    }
    return authFor(c.env).handler(c.req.raw);
  });
  app.on(["GET", "POST"], "/auth/*", (c) => authFor(c.env).handler(c.req.raw));

  // Public product information for the home, sign-up and sign-in pages.
  app.get("/public", (c) =>
    c.json({
      product: { slug: productSlug, name: productName },
      branding: pack.ui.branding,
      signup: options.config.signup,
      marketing: options.config.marketing ?? null,
      pricing: billing.config
        ? {
            trialDays: billing.config.trial.days,
            plans: billing.config.plans.map(({ key, name, interval, limits, prices }) => ({
              key,
              name,
              interval,
              limits,
              prices: prices.map(({ currency, amountMinor }) => ({ currency, amountMinor })),
            })),
          }
        : null,
    }),
  );

  // Events from the billing hub. Trusted only with a valid, fresh hub signature.
  app.post("/billing/events", async (c) => {
    const result = await billing.receive(c.env, c.req.raw);
    return c.json(result.body, result.status as 200);
  });

  // Operator routes for tools/admin. They exist only while ADMIN_TOKEN is set.
  app.use("/admin/*", async (c, next) => {
    const token = c.env.ADMIN_TOKEN;
    const given = c.req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!token) return jsonError(c, 404, "not_found", "No such API route.");
    if (!safeEqual(given, token)) return jsonError(c, 401, "unauthenticated", "Bad admin token.");
    await next();
  });

  const ManualPlan = z.object({
    orgId: z.string().min(1),
    planKey: z.string().min(1),
    until: z.string().date(),
    note: z.string().min(1).max(500),
  });

  app.post("/admin/plan", async (c) => {
    const parsed = ManualPlan.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return jsonError(c, 400, "invalid", "Give orgId, planKey, until (YYYY-MM-DD) and note.");
    const data = createOrgData(c.env, parsed.data.orgId);
    const plan = await billing.setManual(c.env, data, parsed.data);
    if (!plan)
      return jsonError(c, 404, "not_found", "Unknown plan, or this product has no billing.");
    log.info("admin.plan_set", { orgId: parsed.data.orgId, planKey: parsed.data.planKey });
    return c.json({ plan });
  });

  app.get("/admin/plan", async (c) => {
    const orgId = c.req.query("orgId");
    if (!orgId) return jsonError(c, 400, "invalid", "Give orgId.");
    return c.json({ plan: await billing.plan(c.env, createOrgData(c.env, orgId)) });
  });

  // Everything below needs a signed-in member of an org.
  app.use("*", async (c, next) => {
    let identity: Identity | null = null;
    if (options.resolveIdentity) {
      identity = await options.resolveIdentity(c as unknown as Context<{ Bindings: KitEnv }>);
    } else {
      const session = await sessionIdentity(authFor(c.env), c.env, c);
      if (session.kind === "member") identity = session.identity;
      else if (session.kind === "no_org")
        return jsonError(
          c,
          403,
          "no_organization",
          "Your account is not a member of an organisation yet.",
        );
      else identity = await devIdentity(c as unknown as Context<{ Bindings: KitEnv }>);
    }
    if (!identity) return jsonError(c, 401, "unauthenticated", "Sign in to continue.");
    c.set("identity", identity);
    const data = createOrgData(c.env, identity.orgId);
    c.set("data", data);
    if (!(await data.settings.get())) {
      await data.settings.upsert({
        currency: c.env.DEV_CURRENCY ?? "USD",
        locale: "en",
        timezone: "UTC",
        dateOrder: "dmy",
        gatewayLogPayloads: false,
      });
    }
    await next();
  });

  const requireRole = (c: Context<AppEnv>, role: Role) =>
    ROLE_RANK[c.get("identity").role] >= ROLE_RANK[role];

  app.get("/app", async (c) => {
    const identity = c.get("identity");
    const data = c.get("data");
    const [overrides, settings, orgName] = await Promise.all([
      data.uiOverrides.get(),
      data.settings.get(),
      organizationName(c.env, identity.orgId),
    ]);
    return c.json({
      product: { slug: productSlug, name: productName },
      manifest: withBillingNav(
        resolveManifest(pack, identity.role, overrides, (problems) =>
          log.warn("ui_overrides.invalid", { orgId: identity.orgId, problems: problems.length }),
        ),
        billing.enabled && identity.role === "owner",
        Boolean(options.scorer) && identity.role === "owner",
      ),
      ...(await (async () => {
        const e = await billing.entitlementFor(c.env, data);
        return {
          quota: await quotaStatus(data, settings, e?.plan.limits),
          billing: e
            ? {
                status: e.status,
                planKey: e.plan.planKey,
                readOnly: e.readOnly,
                blockedReason: e.blockedReason,
                banner: billing.banner(e.plan),
                trialEndsAt: e.plan.trialEndsAt,
                periodEnd: e.plan.periodEnd,
                graceEndsAt: e.plan.graceEndsAt,
              }
            : null,
        };
      })()),
      settings,
      fields: {
        item: describeFields(pack.result.itemSchema, pack.ui.fields),
        summary: describeFields(pack.result.summarySchema, pack.ui.fields),
      },
      kinds: Object.fromEntries(
        pack.result.kinds.map((k) => [k, pack.ui.fields[`kind:${k}`]?.label ?? humanize(k)]),
      ),
      pack: {
        id: pack.id,
        version: pack.version,
        inputs: Object.fromEntries(
          Object.entries(pack.inputs).map(([k, v]) => [
            k,
            { label: v.label, accept: v.accept, many: v.many ?? false },
          ]),
        ),
        reference: Object.fromEntries(
          Object.entries(pack.reference).map(([k, v]) => [
            k,
            { label: v.label, importFrom: v.importFrom, columns: Object.keys(v.columns) },
          ]),
        ),
        exports: pack.exports.map((e) => ({ id: e.id, label: e.label, format: e.format })),
      },
      user: {
        id: identity.userId,
        email: identity.email,
        name: identity.name,
        role: identity.role,
      },
      org: { id: identity.orgId, name: orgName },
    });
  });

  // ---------- settings, overrides, audit ----------

  app.get("/settings", async (c) => c.json({ settings: await c.get("data").settings.get() }));

  app.patch("/settings", async (c) => {
    if (!requireRole(c, "owner"))
      return jsonError(c, 403, "forbidden", "Only owners can change settings.");
    const parsed = SettingsPatch.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        "invalid",
        parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
      );
    }
    const data = c.get("data");
    const current = await data.settings.get();
    if (!current) return jsonError(c, 404, "not_found", "Settings not found.");
    const next = { ...current, ...parsed.data };
    await data.settings.upsert(next);
    await data.audit.write({
      userId: c.get("identity").userId,
      action: "settings.updated",
      targetType: "org_settings",
      targetId: c.get("identity").orgId,
      detail: { fields: Object.keys(parsed.data) },
    });
    return c.json({ settings: next });
  });

  app.get("/ui-overrides", async (c) => {
    if (!requireRole(c, "owner"))
      return jsonError(c, 403, "forbidden", "Only owners can change the interface.");
    return c.json({ overrides: (await c.get("data").uiOverrides.get()) ?? {} });
  });

  app.put("/ui-overrides", async (c) => {
    if (!requireRole(c, "owner"))
      return jsonError(c, 403, "forbidden", "Only owners can change the interface.");
    const parsed = UiOverridesSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return jsonError(
        c,
        422,
        "invalid",
        parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
      );
    }
    const problems = manifestProblems(applyUiOverrides(pack.ui, parsed.data), {
      inputs: Object.keys(pack.inputs),
      reference: Object.keys(pack.reference),
      kinds: pack.result.kinds,
      itemSchema: pack.result.itemSchema,
      summarySchema: pack.result.summarySchema,
    });
    if (problems.length) return jsonError(c, 422, "invalid", problems.join("; "));
    await c.get("data").uiOverrides.put(parsed.data, c.get("identity").userId);
    await c.get("data").audit.write({
      userId: c.get("identity").userId,
      action: "ui_overrides.updated",
      targetType: "ui_overrides",
      targetId: c.get("identity").orgId,
    });
    return c.json({ overrides: parsed.data });
  });

  app.get("/audit", async (c) => {
    if (!requireRole(c, "owner"))
      return jsonError(c, 403, "forbidden", "Only owners can see the audit log.");
    const entries = await c
      .get("data")
      .audit.list(Math.min(Number(c.req.query("limit") ?? 100), 500));
    return c.json({ entries: entries.map(({ orgId: _o, ...e }) => e) });
  });

  // ---------- reference data ----------

  app.get("/reference/:set", async (c) => {
    const set = c.req.param("set");
    if (!pack.reference[set]) return jsonError(c, 404, "not_found", "Unknown reference set.");
    const data = c.get("data");
    const versions = await data.reference.listSets(set);
    const active = versions.find((v) => v.active) ?? null;
    const q = c.req.query("q");
    const limit = Math.min(Number(c.req.query("limit") ?? 100), 500);
    const offset = Number(c.req.query("offset") ?? 0);
    let rows: unknown[] = [];
    if (active) {
      if (q) {
        const { createReferenceAccessor } = await import("@kit/pipeline");
        const accessor = createReferenceAccessor({
          setId: active.id,
          version: active.version,
          rows: await data.reference.rows(active.id),
        });
        rows = accessor.search(q, limit);
      } else rows = await data.reference.rows(active.id, { limit, offset });
    }
    return c.json({
      set,
      label: pack.reference[set]?.label,
      versions: versions.map(({ orgId: _o, sourceKey: _k, ...v }) => v),
      active: active ? { id: active.id, version: active.version, rowCount: active.rowCount } : null,
      rows,
    });
  });

  app.get("/reference-rows/:rowId", async (c) => {
    const row = await c.get("data").reference.row(c.req.param("rowId"));
    if (!row) return jsonError(c, 404, "not_found", "Row not found.");
    return c.json({
      id: row.id,
      setId: row.setId,
      rowNumber: row.rowNumber,
      key: row.key,
      data: row.data,
    });
  });

  app.post("/reference/:set", async (c) => {
    if (!requireRole(c, "reviewer"))
      return jsonError(c, 403, "forbidden", "Your role cannot import reference data.");
    const set = c.req.param("set");
    const def = pack.reference[set];
    if (!def) return jsonError(c, 404, "not_found", "Unknown reference set.");
    const importBlocked = await billing.blockedReason(c.env, c.get("data"), "import");
    if (importBlocked) return jsonError(c, 402, "plan_required", importBlocked);
    if (!(await c.get("data").limits.hit("upload", 60, 30))) {
      return jsonError(
        c,
        429,
        "rate_limited",
        "Too many uploads in a minute. Wait a moment and try again.",
      );
    }
    const body = await c.req.parseBody();
    const file = body.file;
    if (!(file instanceof File))
      return jsonError(c, 400, "no_file", 'Attach the file in a field named "file".');
    if (file.size > maxUpload) return jsonError(c, 413, "too_large", "The file is too large.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const data = c.get("data");
    const identity = c.get("identity");
    const prepared = await prepareDocument({
      documentId: "reference",
      filename: file.name,
      contentType: file.type,
      bytes,
      inputKind: set,
    });
    const imported = importReference(def, prepared);
    if (imported.fatal) return jsonError(c, 422, "import_failed", imported.fatal);
    const sourceKey = await data.files.put(
      `reference/${set}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]/g, "_")}`,
      bytes,
      file.type || "application/octet-stream",
    );
    const { setId, version } = await data.reference.createVersion({
      setName: set,
      filename: file.name,
      sourceKey,
      importedBy: identity.userId,
      rows: imported.rows,
      errorCount: imported.errors.length,
    });
    await data.audit.write({
      userId: identity.userId,
      action: "reference.imported",
      targetType: "reference_set",
      targetId: setId,
      detail: { set, version, rows: imported.rows.length, errors: imported.errors.length },
    });
    log.info("reference.imported", { orgId: identity.orgId, setId, rows: imported.rows.length });
    return c.json({ setId, version, rowCount: imported.rows.length, errors: imported.errors }, 201);
  });

  // ---------- runs ----------

  app.post("/runs", async (c) => {
    if (!requireRole(c, "reviewer"))
      return jsonError(c, 403, "forbidden", "Your role cannot start runs.");
    const data = c.get("data");
    const identity = c.get("identity");
    if (!(await data.limits.hit("upload", 60, 30))) {
      return jsonError(
        c,
        429,
        "rate_limited",
        "Too many uploads in a minute. Wait a moment and try again.",
      );
    }
    const blocked = await billing.blockedReason(c.env, data, "run");
    if (blocked) return jsonError(c, 402, "plan_required", blocked);
    const quota = await quotaStatus(data, await data.settings.get());
    if (quota.overLimit) {
      return jsonError(
        c,
        429,
        "quota_exceeded",
        "This period's run or page allowance is used up. It resets at the start of next month.",
      );
    }
    const body = await c.req.parseBody({ all: true });
    const files: { kind: string; file: File }[] = [];
    for (const [field, value] of Object.entries(body)) {
      if (!pack.inputs[field]) continue;
      for (const v of Array.isArray(value) ? value : [value])
        if (v instanceof File) files.push({ kind: field, file: v });
    }
    if (files.length === 0) {
      return jsonError(
        c,
        400,
        "no_files",
        `Attach at least one file in a field named after an input: ${Object.keys(pack.inputs).join(", ")}.`,
      );
    }
    for (const [kind, input] of Object.entries(pack.inputs)) {
      if (!input.many && files.filter((f) => f.kind === kind).length > 1)
        return jsonError(c, 400, "too_many", `Only one ${input.label} per run.`);
    }
    const uploads: { kind: string; file: File; bytes: Uint8Array }[] = [];
    for (const { kind, file } of files) {
      if (file.size > maxUpload)
        return jsonError(c, 413, "too_large", `${file.name} is larger than the upload limit.`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { type } = detectDocType(bytes, file.name, file.type);
      const accept = pack.inputs[kind]?.accept ?? [];
      if (type === "unknown" || !accept.includes(type))
        return jsonError(
          c,
          400,
          "unsupported_type",
          `${file.name}: this file type is not accepted for ${pack.inputs[kind]?.label}.`,
        );
      uploads.push({ kind, file, bytes });
    }
    const reference = await activeReferenceVersions(pack, data);
    if ("missing" in reference)
      return jsonError(c, 409, "reference_missing", `Import the ${reference.missing} first.`);
    const run = await startRun(pack, c.env, data, {
      channel: "upload",
      createdBy: identity.userId,
      auditUserId: identity.userId,
      referenceVersions: reference.versions,
      files: uploads.map(
        (u): RunFile => ({
          kind: u.kind,
          filename: u.file.name,
          contentType: u.file.type || "application/octet-stream",
          bytes: u.bytes,
        }),
      ),
    });
    return c.json({ id: run.id }, 201);
  });

  app.get("/runs", async (c) => {
    const status = c.req.query("status") as RunRecord["status"] | undefined;
    const runs = await c
      .get("data")
      .runs.list({ status, limit: Math.min(Number(c.req.query("limit") ?? 50), 200) });
    return c.json({ runs: runs.map(runView) });
  });

  app.get("/runs/:id", async (c) => {
    const data = c.get("data");
    let run = await data.runs.get(c.req.param("id"));
    if (!run) return jsonError(c, 404, "not_found", "Run not found.");
    if (run.status === "ready_for_review" && requireRole(c, "reviewer")) {
      await data.runs.update(run.id, {
        status: "in_review",
        firstOpenedAt: run.firstOpenedAt ?? new Date().toISOString(),
      });
      run = (await data.runs.get(run.id)) ?? run;
    }
    const [items, documents, extractions] = await Promise.all([
      data.items.listByRun(run.id),
      data.documents.listByRun(run.id),
      data.extractions.listByRun(run.id),
    ]);
    return c.json({
      run: runView(run),
      items,
      documents: documents.map(({ r2Key: _k, preparedKey: _p, ...d }) => d),
      extractions: extractions.map((e) => ({
        documentId: e.documentId,
        status: e.status,
        stats: e.stats,
        model: e.model,
      })),
      canApprove: canApprove(run, items),
    });
  });

  function canApprove(run: RunRecord, items: Item[]): boolean {
    return (
      REVIEWABLE.has(run.status) &&
      !hasUnresolvedBlock(run.runFlags) &&
      !items.some((i) => i.status !== "rejected" && hasUnresolvedBlock(i.flags))
    );
  }

  async function reviewableRun(c: Context<AppEnv>) {
    const run = await c.get("data").runs.get(c.req.param("id") ?? "");
    if (!run) return { error: jsonError(c, 404, "not_found", "Run not found.") };
    if (!requireRole(c, "reviewer"))
      return { error: jsonError(c, 403, "forbidden", "Your role cannot review runs.") };
    if (!REVIEWABLE.has(run.status))
      return {
        error: jsonError(c, 409, "not_reviewable", `The run is ${run.status.replace(/_/g, " ")}.`),
      };
    return { run };
  }

  app.patch("/runs/:id/items/:itemId", async (c) => {
    const { run, error } = await reviewableRun(c);
    if (error) return error;
    const parsed = ItemPatch.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return jsonError(c, 400, "invalid", "The edit is not valid.");
    const data = c.get("data");
    const identity = c.get("identity");
    const item = await data.items.get(run.id, c.req.param("itemId"));
    if (!item) return jsonError(c, 404, "not_found", "Item not found.");
    const patch = parsed.data;
    let next = item.data;
    let status = item.status;
    let flags = item.flags;
    if (patch.set && Object.keys(patch.set).length > 0) {
      for (const [path, value] of Object.entries(patch.set)) next = setPath(next, path, value);
      const valid = pack.result.itemSchema.safeParse(next);
      if (!valid.success)
        return jsonError(
          c,
          422,
          "invalid_value",
          valid.error.issues
            .map(
              (i: { path: PropertyKey[]; message: string }) => `${i.path.join(".")}: ${i.message}`,
            )
            .join("; "),
        );
      for (const [path, value] of Object.entries(patch.set)) {
        await data.corrections.add({
          runId: run.id,
          itemId: item.id,
          path,
          before: getPath(item.data, path) ?? null,
          after: value,
          userId: identity.userId,
        });
      }
      // Editing a field resolves the flags pointing at it: the reviewer has set the value.
      const at = new Date().toISOString();
      const edited = new Set(Object.keys(patch.set));
      flags = flags.map((f) =>
        f.path && edited.has(f.path) && !f.resolved
          ? { ...f, resolved: { by: identity.userId, at, note: "value edited" } }
          : f,
      );
      next = valid.data;
      status = "edited";
      if (pack.result.revise) {
        const revised = pack.result.revise({
          item: { ...item, data: next, flags },
          changed: [...edited],
          reference: (await loadReference(pack, data, run.referenceVersions)) as never,
          settings: checkSettings(await data.settings.get()),
        });
        const checked = pack.result.itemSchema.safeParse(revised.data);
        if (!checked.success) return jsonError(c, 422, "invalid_value", "The edit is not valid.");
        next = checked.data;
        flags = revised.flags;
      }
    }
    if (patch.resolveFlags?.length) {
      const at = new Date().toISOString();
      flags = flags.map((f, i) =>
        patch.resolveFlags?.includes(i) && !f.resolved
          ? { ...f, resolved: { by: identity.userId, at, note: patch.note } }
          : f,
      );
    }
    if (patch.status)
      status = patch.status === "approved" && status === "edited" ? "edited" : patch.status;
    await data.items.update(run.id, item.id, { data: next, flags, status });
    await data.audit.write({
      userId: identity.userId,
      action: patch.set ? "item.edited" : "item.updated",
      targetType: "item",
      targetId: item.id,
      detail: {
        runId: run.id,
        paths: Object.keys(patch.set ?? {}),
        status,
        resolved: patch.resolveFlags?.length ?? 0,
      },
    });
    return c.json({ item: await data.items.get(run.id, item.id) });
  });

  app.post("/runs/:id/items/bulk", async (c) => {
    const { run, error } = await reviewableRun(c);
    if (error) return error;
    const parsed = BulkAction.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return jsonError(c, 400, "invalid", "The bulk action is not valid.");
    const data = c.get("data");
    const items = await data.items.listByRun(run.id);
    const targets = items.filter((i) => {
      if (parsed.data.itemIds && !parsed.data.itemIds.includes(i.id)) return false;
      if (parsed.data.unflaggedOnly && i.flags.some((f) => !f.resolved && f.severity !== "info"))
        return false;
      return i.status === "proposed";
    });
    await data.items.setStatus(
      run.id,
      targets.map((i) => i.id),
      parsed.data.action === "approve" ? "approved" : "rejected",
    );
    await data.audit.write({
      userId: c.get("identity").userId,
      action: `items.bulk_${parsed.data.action}`,
      targetType: "run",
      targetId: run.id,
      detail: { count: targets.length },
    });
    return c.json({ updated: targets.length });
  });

  app.post("/runs/:id/flags/resolve", async (c) => {
    const { run, error } = await reviewableRun(c);
    if (error) return error;
    const parsed = z
      .object({
        indices: z.array(z.number().int().nonnegative()),
        note: z.string().max(500).optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return jsonError(c, 400, "invalid", "Give the flag indices to resolve.");
    const identity = c.get("identity");
    const at = new Date().toISOString();
    const runFlags: Flag[] = run.runFlags.map((f, i) =>
      parsed.data.indices.includes(i) && !f.resolved
        ? { ...f, resolved: { by: identity.userId, at, note: parsed.data.note } }
        : f,
    );
    await c.get("data").runs.update(run.id, { runFlags });
    await c.get("data").audit.write({
      userId: identity.userId,
      action: "run.flags_resolved",
      targetType: "run",
      targetId: run.id,
      detail: { count: parsed.data.indices.length },
    });
    return c.json({ runFlags });
  });

  app.post("/runs/:id/review-time", async (c) => {
    const parsed = z
      .object({ seconds: z.number().int().min(1).max(300) })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return jsonError(c, 400, "invalid", "seconds must be 1-300.");
    const run = await c.get("data").runs.get(c.req.param("id"));
    if (!run || !REVIEWABLE.has(run.status)) return c.json({ ok: false });
    await c.get("data").runs.addReviewSeconds(run.id, parsed.data.seconds);
    return c.json({ ok: true });
  });

  app.post("/runs/:id/approve", async (c) => {
    const { run, error } = await reviewableRun(c);
    if (error) return error;
    const data = c.get("data");
    const identity = c.get("identity");
    const items = await data.items.listByRun(run.id);
    if (!canApprove(run, items))
      return jsonError(
        c,
        409,
        "blocked",
        "Resolve every blocking flag (on the run and its items) before approving.",
      );
    const pending = items.filter((i) => i.status === "proposed").map((i) => i.id);
    await data.items.setStatus(run.id, pending, "approved");
    await data.runs.update(run.id, {
      status: "approved",
      approvedAt: new Date().toISOString(),
      approvedBy: identity.userId,
    });
    await data.audit.write({
      userId: identity.userId,
      action: "run.approved",
      targetType: "run",
      targetId: run.id,
      detail: { autoApproved: pending.length },
    });
    const learned = await learnFromRun(data, run, identity.userId);
    return c.json({ ok: true, learned });
  });

  /**
   * Runs the pack's `learn` hook over the run's edited items and upserts the returned rows into
   * new versions of their reference sets. A failure here never undoes the approval.
   */
  async function learnFromRun(data: OrgData, run: RunRecord, userId: string) {
    if (!pack.learn) return [];
    const results: { set: string; version: number; added: number; updated: number }[] = [];
    try {
      // Items the reviewer edited, or confirmed by resolving one of their flags.
      const items = (await data.items.listByRun(run.id)).filter(
        (i) =>
          i.status === "edited" || (i.status === "approved" && i.flags.some((f) => f.resolved)),
      );
      if (items.length === 0) return [];
      const corrections = await data.corrections.listByRun(run.id);
      const active = await activeReferenceVersions(pack, data);
      if ("missing" in active) return [];
      const reference = await loadReference(pack, data, active.versions);
      const bySet = new Map<string, { key: string; normKey: string; data: unknown }[]>();
      for (const item of items) {
        const learned = pack.learn({
          item,
          corrections: corrections
            .filter((k) => k.itemId === item.id)
            .map((k) => ({ path: k.path, before: k.before, after: k.after })),
          reference: reference as never,
          run: runInfo(run),
        });
        for (const { set, row } of learned) {
          const def = pack.reference[set];
          const parsed = def?.rowSchema.safeParse(row);
          if (!def || !parsed?.success) {
            log.warn("learn.invalid_row", { orgId: data.orgId, runId: run.id, set });
            continue;
          }
          const key = def.key(parsed.data);
          const list = bySet.get(set) ?? [];
          list.push({ key, normKey: (def.normalizeKey ?? normalizeKey)(key), data: parsed.data });
          bySet.set(set, list);
        }
      }
      for (const [set, rows] of bySet) {
        const out = await data.reference.learn({
          setName: set,
          rows,
          learnedBy: userId,
          runId: run.id,
        });
        if (!out || out.added + out.updated === 0) continue;
        results.push({ set, version: out.version, added: out.added, updated: out.updated });
        await data.audit.write({
          userId,
          action: "reference.learned",
          targetType: "reference_set",
          targetId: out.setId,
          detail: {
            set,
            version: out.version,
            added: out.added,
            updated: out.updated,
            runId: run.id,
          },
        });
      }
    } catch (error) {
      log.error("learn.failed", {
        orgId: data.orgId,
        runId: run.id,
        error: error instanceof Error ? error.name : "unknown",
      });
    }
    return results;
  }

  app.post("/runs/:id/retry", async (c) => {
    if (!requireRole(c, "reviewer"))
      return jsonError(c, 403, "forbidden", "Your role cannot retry runs.");
    const data = c.get("data");
    const run = await data.runs.get(c.req.param("id"));
    if (!run) return jsonError(c, 404, "not_found", "Run not found.");
    if (run.status !== "failed")
      return jsonError(c, 409, "not_failed", "Only failed runs can be retried.");
    const attempts = run.attempts + 1;
    const workflowId = `${run.id}-${attempts}`;
    await data.runs.update(run.id, {
      attempts,
      workflowId,
      status: "processing",
      stage: "queued",
      failureReason: null,
    });
    await c.env.RUN_WORKFLOW.create({
      id: workflowId,
      params: { orgId: run.orgId, runId: run.id },
    });
    await data.audit.write({
      userId: c.get("identity").userId,
      action: "run.retried",
      targetType: "run",
      targetId: run.id,
      detail: { attempts },
    });
    return c.json({ ok: true });
  });

  // ---------- exports ----------

  app.post("/runs/:id/exports", async (c) => {
    const data = c.get("data");
    const run = await data.runs.get(c.req.param("id"));
    if (!run) return jsonError(c, 404, "not_found", "Run not found.");
    if (run.status !== "approved" && run.status !== "exported")
      return jsonError(c, 409, "not_approved", "Approve the run before exporting.");
    const parsed = z
      .object({ exportId: z.string().optional() })
      .safeParse(await c.req.json().catch(() => ({})));
    const def =
      pack.exports.find((e) => e.id === (parsed.success ? parsed.data.exportId : undefined)) ??
      pack.exports[0];
    if (!def) return jsonError(c, 404, "not_found", "This product has no exports.");
    const items = await data.items.listByRun(run.id);
    // Column order, visibility and headers follow the org's interface overrides, so owners can
    // shape an export to their own system's import layout.
    const ui = resolveManifest(pack, c.get("identity").role, await data.uiOverrides.get());
    const shaped = { ...pack, ui };
    const rendered = renderExport(def, items, exportColumns(shaped, def), pivotFor(shaped));
    const filename = `${productSlug}-${run.id.slice(0, 8)}-${def.id}.${rendered.extension}`;
    const r2Key = await data.files.put(
      `runs/${run.id}/exports/${crypto.randomUUID()}.${rendered.extension}`,
      rendered.bytes,
      rendered.contentType,
    );
    const record = await data.exports.create({
      runId: run.id,
      exportId: def.id,
      format: def.format,
      filename,
      r2Key,
      createdBy: c.get("identity").userId,
    });
    await data.runs.update(run.id, { status: "exported", exportedAt: new Date().toISOString() });
    await data.audit.write({
      userId: c.get("identity").userId,
      action: "export.created",
      targetType: "export",
      targetId: record.id,
      detail: { runId: run.id, rows: exportableItems(def, items).length },
    });
    return c.json({ id: record.id, filename }, 201);
  });

  app.get("/exports/:id", async (c) => {
    const data = c.get("data");
    const record = await data.exports.get(c.req.param("id"));
    if (!record) return jsonError(c, 404, "not_found", "Export not found.");
    const obj = await data.files.get(record.r2Key);
    if (!obj) return jsonError(c, 404, "not_found", "Export file missing.");
    return new Response(obj.body, {
      headers: {
        "content-type": obj.httpMetadata?.contentType ?? "application/octet-stream",
        "content-disposition": `attachment; filename="${record.filename}"`,
        "cache-control": "private, no-store",
      },
    });
  });

  // ---------- documents ----------

  app.get("/documents/:id/content", async (c) => {
    const data = c.get("data");
    const doc = await data.documents.get(c.req.param("id"));
    if (!doc) return jsonError(c, 404, "not_found", "Document not found.");
    const obj = await data.files.get(doc.r2Key);
    if (!obj) return jsonError(c, 404, "not_found", "Document file missing.");
    return new Response(obj.body, {
      headers: {
        "content-type": doc.contentType,
        "content-disposition": `inline; filename="${doc.filename.replace(/"/g, "")}"`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  });

  app.get("/documents/:id/prepared", async (c) => {
    const data = c.get("data");
    const doc = await data.documents.get(c.req.param("id"));
    if (!doc?.preparedKey) return jsonError(c, 404, "not_found", "Document not prepared.");
    const prepared = await data.files.getJson<unknown>(doc.preparedKey);
    return prepared ? c.json(prepared) : jsonError(c, 404, "not_found", "Prepared data missing.");
  });

  // ---------- billing (owners) ----------

  const Checkout = z
    .object({
      planKey: z.string().optional(),
      oneOffKey: z.string().optional(),
      currency: z.string().regex(/^[A-Z]{3}$/),
    })
    .refine((v) => Boolean(v.planKey) !== Boolean(v.oneOffKey), "Choose one plan or one one-off.");

  app.get("/billing", async (c) => {
    if (!requireRole(c, "owner"))
      return jsonError(c, 403, "forbidden", "Only owners can manage billing.");
    if (!billing.config) return c.json({ enabled: false });
    const data = c.get("data");
    const e = await billing.entitlementFor(c.env, data);
    const settings = await data.settings.get();
    return c.json({
      enabled: true,
      plan: e?.plan ?? null,
      entitlement: e
        ? {
            readOnly: e.readOnly,
            blockedReason: e.blockedReason,
            nearLimit: e.nearLimit,
            overLimit: e.overLimit,
          }
        : null,
      banner: e ? billing.banner(e.plan) : null,
      usage: { ...(await billing.usage(data)), seats: await data.members.seatsUsed() },
      currency: e?.plan.currency ?? settings?.currency ?? "USD",
      plans: billing.config.plans.map(({ key, name, interval, limits, prices }) => ({
        key,
        name,
        interval,
        limits,
        prices: prices.map(({ currency, amountMinor }) => ({ currency, amountMinor })),
      })),
      oneOff: billing.config.oneOff.map(({ key, name, prices, grants }) => ({
        key,
        name,
        grants: grants ?? null,
        prices: prices.map(({ currency, amountMinor }) => ({ currency, amountMinor })),
      })),
      payments: await data.billing.payments(),
      canManage: Boolean(
        e?.plan.source === "provider" && e.plan.subscriptionRef && billing.hubFor(c.env),
      ),
    });
  });

  app.post("/billing/checkout", async (c) => {
    if (!requireRole(c, "owner"))
      return jsonError(c, 403, "forbidden", "Only owners can manage billing.");
    const parsed = Checkout.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return jsonError(c, 400, "invalid", parsed.error.issues[0]?.message ?? "Invalid checkout.");
    const offer = parsed.data.planKey
      ? billing.config?.plans.find((p) => p.key === parsed.data.planKey)
      : billing.config?.oneOff.find((o) => o.key === parsed.data.oneOffKey);
    if (!offer) return jsonError(c, 404, "not_found", "Unknown plan.");
    if (!offer.prices.some((p) => p.currency === parsed.data.currency))
      return jsonError(c, 400, "no_price", `This plan has no price in ${parsed.data.currency}.`);
    const hub = billing.hubFor(c.env);
    if (!hub)
      return jsonError(
        c,
        503,
        "billing_unavailable",
        "Billing is not connected yet. Try again later.",
      );
    const data = c.get("data");
    const identity = c.get("identity");
    const email = identity.email ?? (await data.members.ownerEmails())[0];
    if (!email) return jsonError(c, 400, "no_email", "Your account has no email address.");
    // The browser comes back to the host it left from (each product runs on its own host).
    const origin = new URL(c.req.url).origin;
    const checkout = await hub.createCheckout({
      orgId: identity.orgId,
      planKey: parsed.data.planKey,
      oneOffKey: parsed.data.oneOffKey,
      currency: parsed.data.currency,
      customerEmail: email,
      returnUrl: `${origin}/api/billing/return`,
    });
    await data.audit.write({
      userId: identity.userId,
      action: "billing.checkout_started",
      targetType: "checkout",
      targetId: checkout.reference,
      detail: {
        planKey: parsed.data.planKey ?? null,
        oneOffKey: parsed.data.oneOffKey ?? null,
        currency: parsed.data.currency,
      },
    });
    return c.json(checkout, 201);
  });

  // The provider sends the customer back here. Access starts only once the hub has confirmed
  // the payment with the provider; the redirect itself proves nothing.
  app.get("/billing/return", async (c) => {
    const reference = c.req.query("reference") ?? c.req.query("trxref") ?? "";
    const hub = billing.hubFor(c.env);
    let status = "unknown";
    if (reference && hub) {
      const result = await hub.confirmCheckout(reference);
      status = result.status;
      const identity = c.get("identity");
      if (
        result.status === "paid" &&
        result.event &&
        result.event.orgId === identity.orgId &&
        result.event.product === productSlug
      )
        await billing.apply(c.env, c.get("data"), result.event);
    }
    return c.redirect(`/billing?checkout=${encodeURIComponent(status)}`, 302);
  });

  app.post("/billing/manage", async (c) => {
    if (!requireRole(c, "owner"))
      return jsonError(c, 403, "forbidden", "Only owners can manage billing.");
    const hub = billing.hubFor(c.env);
    if (!hub)
      return jsonError(
        c,
        503,
        "billing_unavailable",
        "Billing is not connected yet. Try again later.",
      );
    return c.json(await hub.getManageLink(c.get("identity").orgId));
  });

  // ---------- in-app replay sets (owners) ----------

  const ownerWithScorer = (c: Context<AppEnv>) =>
    !requireRole(c, "owner")
      ? jsonError(c, 403, "forbidden", "Only owners can manage replay sets.")
      : !options.scorer
        ? jsonError(c, 404, "not_supported", "This product has no replay scorer.")
        : null;

  app.get("/eval-sets", async (c) => {
    const denied = ownerWithScorer(c);
    if (denied) return denied;
    const data = c.get("data");
    const sets = await data.evals.listSets();
    return c.json({
      sets: await Promise.all(
        sets.map(async (s) => ({
          id: s.id,
          name: s.name,
          createdAt: s.createdAt,
          cases: (await data.evals.listCases(s.id)).map((k) => ({
            id: k.id,
            name: k.name,
            files: k.files.map((f) => ({ kind: f.kind, filename: f.filename, size: f.size })),
            createdAt: k.createdAt,
          })),
          results: (await data.evals.listResults(s.id)).map(
            ({ orgId: _o, reportKey: _k, ...r }) => r,
          ),
        })),
      ),
    });
  });

  app.post("/eval-sets", async (c) => {
    const denied = ownerWithScorer(c);
    if (denied) return denied;
    const parsed = z
      .object({ name: z.string().trim().min(1).max(120) })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return jsonError(c, 400, "invalid", "Give the set a name.");
    const set = await c.get("data").evals.createSet(parsed.data.name, c.get("identity").userId);
    await c.get("data").audit.write({
      userId: c.get("identity").userId,
      action: "eval_set.created",
      targetType: "eval_set",
      targetId: set.id,
    });
    return c.json({ id: set.id }, 201);
  });

  // A case: the documents (fields named after input kinds) and `expected`, the answer the
  // customer's team keyed, in the same format as the product's fixtures' expected.json.
  app.post("/eval-sets/:id/cases", async (c) => {
    const denied = ownerWithScorer(c);
    if (denied) return denied;
    const data = c.get("data");
    const set = await data.evals.getSet(c.req.param("id"));
    if (!set) return jsonError(c, 404, "not_found", "Replay set not found.");
    const body = await c.req.parseBody({ all: true });
    const expectedRaw =
      body.expected instanceof File
        ? await body.expected.text()
        : typeof body.expected === "string"
          ? body.expected
          : "";
    let expected: unknown;
    try {
      expected = options.scorer?.expectedSchema.parse(JSON.parse(expectedRaw));
    } catch {
      return jsonError(
        c,
        422,
        "invalid_expected",
        "The expected answer is not valid JSON in this product's expected.json format.",
      );
    }
    const files: { kind: string; file: File }[] = [];
    for (const [field, value] of Object.entries(body))
      if (pack.inputs[field])
        for (const v of Array.isArray(value) ? value : [value])
          if (v instanceof File) files.push({ kind: field, file: v });
    if (files.length === 0) return jsonError(c, 400, "no_files", "Attach the case's documents.");
    const caseId = crypto.randomUUID();
    const stored = [];
    for (const { kind, file } of files) {
      if (file.size > maxUpload)
        return jsonError(c, 413, "too_large", `${file.name} is larger than the upload limit.`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const contentType = file.type || "application/octet-stream";
      const r2Key = await data.files.put(
        `evals/sets/${set.id}/${caseId}/${crypto.randomUUID()}`,
        bytes,
        contentType,
      );
      stored.push({ kind, filename: file.name, contentType, r2Key, size: bytes.byteLength });
    }
    const name =
      typeof body.name === "string" && body.name.trim()
        ? body.name.trim().slice(0, 120)
        : (files[0]?.file.name ?? "case");
    const row = await data.evals.addCase({ setId: set.id, name, files: stored, expected });
    return c.json({ id: row.id }, 201);
  });

  app.delete("/eval-sets/:id/cases/:caseId", async (c) => {
    const denied = ownerWithScorer(c);
    if (denied) return denied;
    await c.get("data").evals.deleteCase(c.req.param("id"), c.req.param("caseId"));
    return c.json({ ok: true });
  });

  app.post("/eval-sets/:id/run", async (c) => {
    const denied = ownerWithScorer(c);
    if (denied) return denied;
    const data = c.get("data");
    const set = await data.evals.getSet(c.req.param("id"));
    if (!set) return jsonError(c, 404, "not_found", "Replay set not found.");
    const blocked = await billing.blockedReason(c.env, data, "run");
    if (blocked) return jsonError(c, 402, "plan_required", blocked);
    const cases = await data.evals.listCases(set.id);
    if (cases.length === 0) return jsonError(c, 400, "no_cases", "Add at least one case first.");
    const result = await data.evals.createResult({
      setId: set.id,
      mode: c.env.LLM_MODE === "replay" ? "replay" : "live",
      caseCount: cases.length,
      createdBy: c.get("identity").userId,
    });
    await c.env.RUN_WORKFLOW.create({
      id: `eval-${result.id}`,
      params: { orgId: data.orgId, runId: "", evalResultId: result.id },
    });
    await data.audit.write({
      userId: c.get("identity").userId,
      action: "eval_set.run",
      targetType: "eval_result",
      targetId: result.id,
      detail: { cases: cases.length },
    });
    return c.json({ id: result.id }, 201);
  });

  app.get("/eval-results/:id", async (c) => {
    const denied = ownerWithScorer(c);
    if (denied) return denied;
    const data = c.get("data");
    const result = await data.evals.getResult(c.req.param("id"));
    if (!result) return jsonError(c, 404, "not_found", "Result not found.");
    const report = result.reportKey
      ? await data.files.getJson<ReplayReport>(result.reportKey)
      : null;
    const { orgId: _o, reportKey: _k, ...rest } = result;
    return c.json({ result: rest, report });
  });

  // The same self-contained HTML report as `pnpm replay`, served only to the org's owners.
  app.get("/eval-results/:id/report", async (c) => {
    const denied = ownerWithScorer(c);
    if (denied) return denied;
    const data = c.get("data");
    const result = await data.evals.getResult(c.req.param("id"));
    const report = result?.reportKey
      ? await data.files.getJson<ReplayReport>(result.reportKey)
      : null;
    if (!report) return jsonError(c, 404, "not_found", "The report is not ready yet.");
    return new Response(renderHtmlReport(report), {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
      },
    });
  });

  // ---------- email intake ----------

  const IntakePut = z.object({
    allowlist: z
      .array(
        z
          .string()
          .trim()
          .toLowerCase()
          .regex(
            /^(@[a-z0-9-]+(\.[a-z0-9-]+)+|[^@\s]+@[a-z0-9-]+(\.[a-z0-9-]+)+)$/,
            "Use an address like buyer@customer.com or a domain like @customer.com",
          ),
      )
      .max(200),
  });

  const newLocalPart = () => {
    const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
    const bytes = crypto.getRandomValues(new Uint8Array(10));
    return `orders-${[...bytes].map((b) => alphabet[b % alphabet.length]).join("")}`;
  };

  const intakeView = (env: KitEnv, settings: IntakeSettings | null) => ({
    enabled: Boolean(pack.intake?.email),
    domain: env.EMAIL_INTAKE_DOMAIN ?? null,
    address:
      settings && env.EMAIL_INTAKE_DOMAIN
        ? `${settings.localPart}@${env.EMAIL_INTAKE_DOMAIN}`
        : null,
    localPart: settings?.localPart ?? null,
    allowlist: settings?.allowlist ?? [],
  });

  app.get("/intake", async (c) => {
    if (!requireRole(c, "owner"))
      return jsonError(c, 403, "forbidden", "Only owners can manage email intake.");
    return c.json(intakeView(c.env, await c.get("data").intake.get()));
  });

  app.put("/intake", async (c) => {
    if (!requireRole(c, "owner"))
      return jsonError(c, 403, "forbidden", "Only owners can manage email intake.");
    if (!pack.intake?.email)
      return jsonError(c, 404, "not_supported", "This product does not take orders by email.");
    const parsed = IntakePut.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return jsonError(c, 422, "invalid", parsed.error.issues[0]?.message ?? "Invalid allowlist.");
    const data = c.get("data");
    const current = await data.intake.get();
    const settings = {
      localPart: current?.localPart ?? newLocalPart(),
      allowlist: [...new Set(parsed.data.allowlist)],
    };
    await data.intake.put(settings, c.get("identity").userId);
    await data.audit.write({
      userId: c.get("identity").userId,
      action: "intake.updated",
      targetType: "intake",
      detail: { allowlist: settings.allowlist.length, created: !current },
    });
    return c.json(intakeView(c.env, settings));
  });

  app.post("/intake/rotate", async (c) => {
    if (!requireRole(c, "owner"))
      return jsonError(c, 403, "forbidden", "Only owners can manage email intake.");
    const data = c.get("data");
    const current = await data.intake.get();
    if (!current) return jsonError(c, 404, "not_found", "Set up email intake first.");
    const settings = { ...current, localPart: newLocalPart() };
    await data.intake.put(settings, c.get("identity").userId);
    await data.audit.write({
      userId: c.get("identity").userId,
      action: "intake.rotated",
      targetType: "intake",
    });
    return c.json(intakeView(c.env, settings));
  });

  // ---------- usage ----------

  app.get("/usage", async (c) => {
    if (!requireRole(c, "owner"))
      return jsonError(c, 403, "forbidden", "Only owners can see usage.");
    const data = c.get("data");
    const to = c.req.query("to") ?? new Date().toISOString();
    const from = c.req.query("from") ?? new Date(Date.now() - 30 * 86400_000).toISOString();
    const [runs, llm] = await Promise.all([
      data.runs.countSince(from, to),
      data.llmCalls.usage(from, to),
    ]);
    return c.json({ from, to, runs: runs.runs, pages: runs.pages, ...llm });
  });

  app.all("*", (c) => jsonError(c, 404, "not_found", "No such API route."));

  return new Hono<AppEnv>().route("/api", app);
}
