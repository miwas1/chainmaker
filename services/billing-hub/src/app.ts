import { safeEqual } from "@kit/billing";
import { Hono } from "hono";
import type { HubEnv } from "./env";
import { createHub, type HubDeps } from "./hub";

const page = (
  title: string,
  body: string,
) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font:16px system-ui;max-width:28rem;margin:4rem auto;padding:0 1rem;color:#111}button{font:inherit;padding:.6rem 1rem;margin:.25rem;border-radius:.4rem;border:1px solid #999;cursor:pointer}.pay{background:#0f766e;color:#fff;border-color:#0f766e}</style></head><body>${body}</body></html>`;
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Public routes: the two provider webhooks. The fake provider's pages exist only with
 * FAKE_PROVIDER=true (local and tests), and /admin/* only while HUB_ADMIN_TOKEN is set.
 */
export function createHubApp(deps: HubDeps) {
  const app = new Hono<{ Bindings: HubEnv }>();
  const hub = (env: HubEnv) => createHub(env, deps);

  app.post("/webhooks/paystack", async (c) => {
    const r = await hub(c.env).handleWebhook("paystack", c.req.raw);
    return c.json(r.body, r.status as 200);
  });
  app.post("/webhooks/stripe", async (c) => {
    const r = await hub(c.env).handleWebhook("stripe", c.req.raw);
    return c.json(r.body, r.status as 200);
  });

  // ---------- fake provider ----------
  app.use("/fake/*", async (c, next) => {
    if (c.env.FAKE_PROVIDER !== "true") return c.json({ error: "not found" }, 404);
    await next();
  });
  app.get("/fake/checkout/:reference", (c) =>
    c.html(
      page(
        "Test checkout",
        `<h1>Test checkout</h1><p>No real payment is taken. Reference <code>${escapeHtml(c.req.param("reference"))}</code>.</p>
<form method="post"><button class="pay" name="outcome" value="paid">Pay</button><button name="outcome" value="failed">Decline</button></form>`,
      ),
    ),
  );
  app.post("/fake/checkout/:reference", async (c) => {
    const form = await c.req.parseBody();
    const returnUrl = await hub(c.env).fakePay(
      c.req.param("reference"),
      form.outcome === "failed" ? "failed" : "paid",
    );
    return returnUrl ? c.redirect(returnUrl, 303) : c.json({ error: "unknown checkout" }, 404);
  });
  app.get("/fake/manage/:subscription", (c) =>
    c.html(
      page(
        "Manage subscription",
        `<h1>Manage subscription</h1><form method="post"><button name="kind" value="will_not_renew">Cancel at period end</button></form>`,
      ),
    ),
  );
  app.post("/fake/manage/:subscription", async (c) => {
    await hub(c.env).fakeEmit(c.req.param("subscription"), "will_not_renew");
    return c.html(
      page("Cancelled", "<p>The subscription will not renew. You can close this page.</p>"),
    );
  });
  /** Tests and local development: emit a renewal, failed payment, cancellation or end. */
  app.post("/fake/events", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      subscriptionRef?: string;
      kind?: string;
      periodEnd?: string;
    };
    const kinds = ["renewed", "payment_failed", "will_not_renew", "ended"] as const;
    const kind = kinds.find((k) => k === body.kind);
    if (!body.subscriptionRef || !kind)
      return c.json({ error: "give subscriptionRef and kind" }, 400);
    const result = await hub(c.env).fakeEmit(body.subscriptionRef, kind, body.periodEnd);
    return result ? c.json({ result }) : c.json({ error: "unknown subscription" }, 404);
  });

  // ---------- admin ----------
  app.use("/admin/*", async (c, next) => {
    const token = c.env.HUB_ADMIN_TOKEN;
    if (!token) return c.json({ error: "not found" }, 404);
    const given = c.req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!safeEqual(given, token)) return c.json({ error: "unauthenticated" }, 401);
    await next();
  });
  app.get("/admin/events", async (c) => {
    const statuses = (c.req.query("status") ?? "failed,parked,retrying").split(",");
    const events = await hub(c.env).listEvents(statuses);
    return c.json({ events: events.map(({ payload: _p, ...e }) => e) });
  });
  app.post("/admin/events/:id/retry", async (c) =>
    c.json({ result: await hub(c.env).deliver(c.req.param("id")) }),
  );
  // Products register themselves from their own repositories (pnpm admin hub:register).
  app.get("/admin/products", async (c) => {
    const registry = await hub(c.env).registry();
    return c.json({
      products: Object.values(registry).map((p) => ({
        slug: p.slug,
        name: p.name,
        domains: p.domains,
        plans: p.billing.plans.map((pl) => pl.key),
      })),
    });
  });
  app.put("/admin/products/:slug", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { slug?: string } | null;
    if (!body || body.slug !== c.req.param("slug"))
      return c.json({ error: "the body's slug must match the URL" }, 400);
    const result = await hub(c.env).registerProduct(body);
    return result.ok
      ? c.json({ product: result.entry.slug })
      : c.json({ error: "invalid product", problems: result.problems }, 400);
  });
  app.delete("/admin/products/:slug", async (c) => {
    await hub(c.env).removeProduct(c.req.param("slug"));
    return c.json({ ok: true });
  });
  app.post("/admin/sync-plans", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { product?: string; mode?: string };
    if (!body.product) return c.json({ error: "give product" }, 400);
    if (body.mode !== "test" && body.mode !== "live")
      return c.json({ error: "mode must be test or live" }, 400);
    try {
      return c.json({ plans: await hub(c.env).syncPlans(body.product, body.mode) });
    } catch (e) {
      return c.json({ error: e instanceof Error ? e.message : "sync failed" }, 400);
    }
  });

  app.all("*", (c) => c.json({ error: "not found" }, 404));
  return app;
}
