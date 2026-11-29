import { env, exports } from "cloudflare:workers";
import { createOrgData } from "@kit/server";
import { beforeAll, describe, expect, it } from "vitest";
import orderPdf from "../../fixtures/cases/k01-clean-pdf/inputs/order-ord-1.pdf?inline";
import aliasesCsv from "../../fixtures/cases/k01-clean-pdf/reference/aliases.csv?raw";
import catalogCsv from "../../fixtures/cases/k01-clean-pdf/reference/catalog.csv?raw";
import { mailbox } from "./entry";

// Real sign-up, sessions and organisations (Better Auth on local D1). Requests use a non-local
// host so the development sign-in can never stand in for a session.

const ORIGIN = "https://app.test";
const PASSWORD = "correct horse battery 9";

interface Session {
  cookie: string;
  orgId: string;
}

function cookieFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

async function call(path: string, init: RequestInit & { session?: Session | string } = {}) {
  const headers = new Headers(init.headers);
  headers.set("origin", ORIGIN);
  const cookie = typeof init.session === "string" ? init.session : init.session?.cookie;
  if (cookie) headers.set("cookie", cookie);
  return exports.default.fetch(`${ORIGIN}/api${path}`, { ...init, headers });
}

const json = (body: unknown, method = "POST"): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

async function signUp(email: string, name: string): Promise<string> {
  const res = await call("/auth/sign-up/email", json({ email, password: PASSWORD, name }));
  expect(res.status, await res.clone().text()).toBe(200);
  return cookieFrom(res);
}

async function signUpWithOrg(email: string, orgName: string): Promise<Session> {
  const cookie = await signUp(email, orgName);
  const res = await call("/auth/organization/create", {
    ...json({ name: orgName, slug: orgName.toLowerCase().replace(/\W+/g, "-") }),
    session: cookie,
  });
  expect(res.status, await res.clone().text()).toBe(200);
  const org = (await res.json()) as { id: string };
  return { cookie, orgId: org.id };
}

function bytes(dataUrl: string): Uint8Array {
  return Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), (c) => c.charCodeAt(0));
}

/** Imports both reference sets; returns the catalog import's response. */
async function importReference(s: Session) {
  const aliases = new FormData();
  aliases.append("file", new File([aliasesCsv], "aliases.csv", { type: "text/csv" }));
  await call("/reference/aliases", { method: "POST", body: aliases, session: s });
  const form = new FormData();
  form.append("file", new File([catalogCsv], "catalog.csv", { type: "text/csv" }));
  return call("/reference/catalog", { method: "POST", body: form, session: s });
}

async function startRun(s: Session) {
  const form = new FormData();
  form.append(
    "document",
    new File([bytes(orderPdf)], "order-ord-1.pdf", { type: "application/pdf" }),
  );
  return call("/runs", { method: "POST", body: form, session: s });
}

async function waitForRun(s: Session, id: string) {
  for (let i = 0; i < 200; i++) {
    const body = (await (await call(`/runs/${id}`, { session: s })).json()) as {
      run: { status: string };
      items: { id: string }[];
      documents: { id: string }[];
    };
    if (!["received", "processing"].includes(body.run.status)) return body;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("run did not finish");
}

let alice: Session;
let bob: Session;
let runId: string;
let itemId: string;
let documentId: string;
let exportId: string;
let referenceRowId: string;

beforeAll(async () => {
  alice = await signUpWithOrg("alice@acme.test", "Acme Books");
  bob = await signUpWithOrg("bob@other.test", "Other Books");
  expect((await importReference(alice)).status).toBe(201);
  const created = await startRun(alice);
  expect(created.status).toBe(201);
  runId = ((await created.json()) as { id: string }).id;
  const detail = await waitForRun(alice, runId);
  itemId = detail.items[0]?.id ?? "";
  documentId = detail.documents[0]?.id ?? "";
  const rows = (await (await call("/reference/catalog", { session: alice })).json()) as {
    rows: { id: string }[];
  };
  referenceRowId = rows.rows[0]?.id ?? "";
  expect((await call(`/runs/${runId}/approve`, { ...json({}), session: alice })).status).toBe(200);
  const exp = await call(`/runs/${runId}/exports`, { ...json({}), session: alice });
  exportId = ((await exp.json()) as { id: string }).id;
});

describe("sessions", () => {
  it("rejects requests without a session and serves the public page data to anyone", async () => {
    expect((await call("/runs")).status).toBe(401);
    const pub = (await (await call("/public")).json()) as {
      product: { name: string };
      signup: string;
    };
    expect(pub).toMatchObject({ product: { name: "Kit Test Desk" }, signup: "open" });
  });

  it("signs in with email and password and starts in the user's organisation", async () => {
    const res = await call(
      "/auth/sign-in/email",
      json({ email: "alice@acme.test", password: PASSWORD }),
    );
    expect(res.status).toBe(200);
    const app = (await (await call("/app", { session: cookieFrom(res) })).json()) as {
      org: { id: string; name: string };
      user: { role: string };
    };
    expect(app.org).toMatchObject({ id: alice.orgId, name: "Acme Books" });
    expect(app.user.role).toBe("owner");
    const audit = (await (await call("/audit", { session: alice })).json()) as {
      entries: { action: string }[];
    };
    expect(audit.entries.map((e) => e.action)).toEqual(
      expect.arrayContaining([
        "auth.sign_in",
        "run.created",
        "reference.imported",
        "run.approved",
        "export.created",
      ]),
    );
  });

  it("rejects a wrong password", async () => {
    expect(
      (
        await call(
          "/auth/sign-in/email",
          json({ email: "alice@acme.test", password: "wrong password 1" }),
        )
      ).status,
    ).toBe(401);
  });
});

describe("tenant isolation: another org cannot reach Acme's data through any route", () => {
  const routes = (): [string, string][] => [
    ["GET", `/runs/${runId}`],
    ["PATCH", `/runs/${runId}/items/${itemId}`],
    ["POST", `/runs/${runId}/items/bulk`],
    ["POST", `/runs/${runId}/flags/resolve`],
    ["POST", `/runs/${runId}/review-time`],
    ["POST", `/runs/${runId}/approve`],
    ["POST", `/runs/${runId}/retry`],
    ["POST", `/runs/${runId}/exports`],
    ["GET", `/exports/${exportId}`],
    ["GET", `/documents/${documentId}/content`],
    ["GET", `/documents/${documentId}/prepared`],
    ["GET", `/reference-rows/${referenceRowId}`],
  ];

  it("has the ids it needs", () => {
    expect([runId, itemId, documentId, exportId, referenceRowId].every(Boolean)).toBe(true);
  });

  it("every id-addressed route answers 404 (or does nothing) for the other org", async () => {
    for (const [method, path] of routes()) {
      const body =
        method === "GET"
          ? undefined
          : JSON.stringify(
              path.endsWith("/review-time")
                ? { seconds: 30 }
                : path.endsWith("/bulk")
                  ? { action: "approve" }
                  : path.endsWith("/resolve")
                    ? { indices: [0] }
                    : {},
            );
      const res = await call(path ?? "", {
        method,
        body,
        headers: { "content-type": "application/json" },
        session: bob,
      });
      if (path?.endsWith("/review-time")) {
        expect(await res.json(), path).toEqual({ ok: false });
      } else {
        expect(res.status, `${method} ${path}`).toBe(404);
      }
    }
  });

  it("lists, reference data, usage and audit show only the org's own data", async () => {
    const runs = (await (await call("/runs", { session: bob })).json()) as { runs: unknown[] };
    expect(runs.runs).toEqual([]);
    const ref = (await (await call("/reference/catalog", { session: bob })).json()) as {
      active: unknown;
      rows: unknown[];
      versions: unknown[];
    };
    expect(ref).toMatchObject({ active: null, rows: [], versions: [] });
    const search = (await (await call("/reference/catalog?q=SKU", { session: bob })).json()) as {
      rows: unknown[];
    };
    expect(search.rows).toEqual([]);
    const usage = (await (await call("/usage", { session: bob })).json()) as {
      runs: number;
      calls: number;
    };
    expect(usage).toMatchObject({ runs: 0, calls: 0 });
    const audit = (await (await call("/audit", { session: bob })).json()) as {
      entries: { targetId: string | null }[];
    };
    expect(audit.entries.some((e) => e.targetId === runId)).toBe(false);
  });

  it("the data layer prefixes R2 keys per org and refuses keys outside it", async () => {
    const acme = createOrgData(env, alice.orgId);
    const other = createOrgData(env, bob.orgId);
    const key = await acme.files.put("probe.txt", "secret", "text/plain");
    expect(key.startsWith(`org/${alice.orgId}/`)).toBe(true);
    expect(await other.files.get(key)).toBeNull();
  });
});

describe("roles are enforced by the server", () => {
  let viewer: Session;
  let reviewer: Session;

  async function join(email: string, role: "viewer" | "reviewer"): Promise<Session> {
    const invite = await call("/auth/organization/invite-member", {
      ...json({ email, role, organizationId: alice.orgId }),
      session: alice,
    });
    expect(invite.status, await invite.clone().text()).toBe(200);
    const message = mailbox.sent.findLast((m) => m.to === email);
    const invitationId = message?.text.match(/accept-invitation\/([\w-]+)/)?.[1];
    expect(invitationId).toBeTruthy();
    const cookie = await signUp(email, role);
    const accepted = await call("/auth/organization/accept-invitation", {
      ...json({ invitationId }),
      session: cookie,
    });
    expect(accepted.status, await accepted.clone().text()).toBe(200);
    await call("/auth/organization/set-active", {
      ...json({ organizationId: alice.orgId }),
      session: cookie,
    });
    return { cookie, orgId: alice.orgId };
  }

  beforeAll(async () => {
    viewer = await join("vera@acme.test", "viewer");
    reviewer = await join("rex@acme.test", "reviewer");
  });

  it("viewers can read but not change anything", async () => {
    expect((await call(`/runs/${runId}`, { session: viewer })).status).toBe(200);
    expect((await startRun(viewer)).status).toBe(403);
    expect((await importReference(viewer)).status).toBe(403);
    expect((await call(`/runs/${runId}/approve`, { ...json({}), session: viewer })).status).toBe(
      403,
    );
    expect((await call("/usage", { session: viewer })).status).toBe(403);
    const app = (await (await call("/app", { session: viewer })).json()) as {
      manifest: { nav: { view: string }[] };
      user: { role: string };
    };
    expect(app.user.role).toBe("viewer");
    expect(app.manifest.nav.map((n) => n.view)).not.toContain("intake");
    expect(app.manifest.nav.map((n) => n.view)).not.toContain("usage");
  });

  it("reviewers can work runs and reference data but not owner pages", async () => {
    expect((await importReference(reviewer)).status).toBe(201);
    expect((await call("/usage", { session: reviewer })).status).toBe(403);
    expect(
      (await call("/settings", { ...json({ currency: "USD" }, "PATCH"), session: reviewer }))
        .status,
    ).toBe(403);
    expect((await call("/ui-overrides", { ...json({}, "PUT"), session: reviewer })).status).toBe(
      403,
    );
    expect((await call("/audit", { session: reviewer })).status).toBe(403);
    // Better Auth's own member endpoints follow the same roles.
    expect(
      (
        await call("/auth/organization/invite-member", {
          ...json({ email: "x@acme.test", role: "viewer", organizationId: alice.orgId }),
          session: reviewer,
        })
      ).status,
    ).not.toBe(200);
  });

  it("owners can change settings, validated", async () => {
    expect(
      (
        await call("/settings", {
          ...json({ timezone: "Africa/Lagos", dateOrder: "dmy" }, "PATCH"),
          session: alice,
        })
      ).status,
    ).toBe(200);
    expect(
      (await call("/settings", { ...json({ timezone: "Mars/Olympus" }, "PATCH"), session: alice }))
        .status,
    ).toBe(400);
  });
});

describe("per-org UI overrides", () => {
  it("hiding a column and relabelling a field changes GET /api/app for that org only", async () => {
    const put = await call("/ui-overrides", {
      ...json(
        { review: { hideColumns: ["note"] }, fields: { code: { label: "Customer code" } } },
        "PUT",
      ),
      session: alice,
    });
    expect(put.status, await put.clone().text()).toBe(200);
    type App = {
      manifest: {
        views: {
          review: { panels: { type: string; columns?: { path: string; label?: string }[] }[] };
        };
        fields: Record<string, { label?: string }>;
      };
    };
    const table = (app: App) =>
      app.manifest.views.review.panels.find((p) => p.type === "table")?.columns ?? [];
    const acme = (await (await call("/app", { session: alice })).json()) as App;
    expect(table(acme).map((c) => c.path)).not.toContain("note");
    expect(table(acme).find((c) => c.path === "code")?.label).toBe("Customer code");
    const other = (await (await call("/app", { session: bob })).json()) as App;
    expect(table(other).map((c) => c.path)).toContain("note");
    expect(table(other).find((c) => c.path === "code")?.label).toBeUndefined();
  });

  it("rejects an override with an unknown path, and ignores a stored invalid one", async () => {
    expect(
      (
        await call("/ui-overrides", {
          ...json({ review: { columnOrder: ["nope"] }, fields: { nope: { label: "x" } } }, "PUT"),
          session: alice,
        })
      ).status,
    ).toBe(422);
    await createOrgData(env, bob.orgId).uiOverrides.put(
      { fields: { notAField: { label: "Broken" } } },
      "test",
    );
    const res = await call("/app", { session: bob });
    expect(res.status).toBe(200);
    const app = (await res.json()) as { manifest: { fields: Record<string, unknown> } };
    expect(app.manifest.fields.notAField).toBeUndefined();
  });
});

describe("metering", () => {
  it("usage for a period matches llm_calls", async () => {
    const from = new Date(Date.now() - 86_400_000).toISOString();
    const to = new Date(Date.now() + 86_400_000).toISOString();
    const usage = (await (
      await call(`/usage?from=${from}&to=${to}`, { session: alice })
    ).json()) as {
      runs: number;
      pages: number;
      calls: number;
      costMicroUsd: number;
      inputTokens: number;
    };
    const direct = await env.DB.prepare(
      "select count(*) as calls, coalesce(sum(cost_micro_usd),0) as cost, coalesce(sum(input_tokens),0) as tokens from llm_calls where org_id = ?",
    )
      .bind(alice.orgId)
      .first<{ calls: number; cost: number; tokens: number }>();
    expect(usage.runs).toBe(1);
    expect(usage.pages).toBe(1);
    expect(usage.calls).toBe(direct?.calls);
    expect(usage.costMicroUsd).toBe(direct?.cost);
    expect(usage.inputTokens).toBe(direct?.tokens);
    expect(usage.calls).toBeGreaterThan(0);
  });

  it("blocks new runs when the period's run quota is used up", async () => {
    const data = createOrgData(env, alice.orgId);
    const settings = await data.settings.get();
    if (!settings) throw new Error("settings missing");
    await data.settings.upsert({ ...settings, quotas: { runsPerPeriod: 1 } });
    const app = (await (await call("/app", { session: alice })).json()) as {
      quota: { runsUsed: number; runsLimit: number; overLimit: boolean };
    };
    expect(app.quota).toMatchObject({ runsUsed: 1, runsLimit: 1, overLimit: true });
    const res = await startRun(alice);
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toBe("quota_exceeded");
    await data.settings.upsert({ ...settings, quotas: null });
  });

  it("rate-limits uploads per org with a fixed window", async () => {
    const data = createOrgData(env, "org-rate-test");
    expect(await data.limits.hit("upload", 60, 2)).toBe(true);
    expect(await data.limits.hit("upload", 60, 2)).toBe(true);
    expect(await data.limits.hit("upload", 60, 2)).toBe(false);
  });
});
