import { env } from "cloudflare:workers";
import { type BillingEvent, SIGNATURE_HEADER, verifyEvent } from "@kit/billing";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vitest";
import { hmacHex } from "../src/adapters/types";
import { createHubApp } from "../src/app";
import * as t from "../src/db/schema";
import { createHub, MAX_ATTEMPTS } from "../src/hub";
import { testRegistry as registry } from "./registry";

const db = drizzle(env.HUB_DB, { schema: t });
const A = "alpha-desk";
const B = "beta-desk";

interface Delivery {
  url: string;
  body: string;
  signature: string | null;
}

function hubWith(status = 200, extra: Partial<typeof env> = {}) {
  const deliveries: Delivery[] = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    deliveries.push({
      url: String(url),
      body: String(init?.body),
      signature: new Headers(init?.headers).get(SIGNATURE_HEADER),
    });
    return new Response("{}", { status });
  }) as typeof fetch;
  const e = { ...env, ...extra };
  return {
    hub: createHub(e, { registry, fetcher }),
    app: createHubApp({ registry, fetcher }),
    env: e,
    deliveries,
  };
}

let n = 0;
async function seedCheckout(
  product: string,
  provider: "stripe" | "paystack" | "fake",
  extra: Partial<typeof t.checkouts.$inferInsert> = {},
) {
  const reference = `kit_test_${++n}_${Date.now()}`;
  await db.insert(t.checkouts).values({
    reference,
    product,
    orgId: `org_${n}`,
    planKey: product === A ? "firm" : "team",
    currency: provider === "paystack" ? "NGN" : "USD",
    amountMinor: provider === "paystack" ? 10000000 : 9900,
    provider,
    env: "local",
    customerEmail: "owner@example.com",
    returnUrl: "https://a.test/api/billing/return",
    status: "open",
    createdAt: new Date().toISOString(),
    ...extra,
  });
  return { reference, orgId: `org_${n}` };
}

async function stripeRequest(
  event: object,
  secret = "whsec_hub_tests",
  at = Math.floor(Date.now() / 1000),
) {
  const body = JSON.stringify(event);
  const sig = await hmacHex("SHA-256", secret, `${at}.${body}`);
  return new Request("https://hub.test/webhooks/stripe", {
    method: "POST",
    body,
    headers: { "stripe-signature": `t=${at},v1=${sig}` },
  });
}

async function paystackRequest(event: object, key = "sk_test_hub_tests") {
  const body = JSON.stringify(event);
  return new Request("https://hub.test/webhooks/paystack", {
    method: "POST",
    body,
    headers: { "x-paystack-signature": await hmacHex("SHA-512", key, body) },
  });
}

const delivered = (d: Delivery) => JSON.parse(d.body) as BillingEvent;

describe("stripe webhooks", () => {
  it("accepts a valid signature and delivers a signed checkout.completed to the right product", async () => {
    const { app, deliveries, env: e } = hubWith();
    const { reference, orgId } = await seedCheckout(A, "stripe");
    const res = await app.fetch(
      await stripeRequest({
        id: `evt_${reference}`,
        type: "checkout.session.completed",
        created: Math.floor(Date.now() / 1000),
        data: {
          object: {
            id: "cs_test_1",
            client_reference_id: reference,
            subscription: `sub_${reference}`,
            customer: "cus_1",
            amount_total: 9900,
            currency: "usd",
          },
        },
      }),
      e,
    );
    expect(res.status).toBe(200);
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]?.url).toBe("https://a.test/api/billing/events");
    const event = delivered(deliveries[0] as Delivery);
    expect(event).toMatchObject({
      type: "checkout.completed",
      product: A,
      orgId,
      planKey: "firm",
      subscriptionRef: `sub_${reference}`,
      amount: { amountMinor: 9900, currency: "USD" },
    });
    expect(
      await verifyEvent("event-secret-a", deliveries[0]?.signature, deliveries[0]?.body ?? ""),
    ).toEqual({ ok: true });
    expect(
      await verifyEvent("event-secret-b", deliveries[0]?.signature, deliveries[0]?.body ?? ""),
    ).toMatchObject({ ok: false });
  });

  it("rejects a bad signature or a stale one, and stores nothing", async () => {
    const { app, deliveries, env: e } = hubWith();
    const event = { id: "evt_bad", type: "checkout.session.completed", data: { object: {} } };
    expect((await app.fetch(await stripeRequest(event, "whsec_wrong"), e)).status).toBe(401);
    expect(
      (
        await app.fetch(
          await stripeRequest(event, "whsec_hub_tests", Math.floor(Date.now() / 1000) - 600),
          e,
        )
      ).status,
    ).toBe(401);
    expect(deliveries).toHaveLength(0);
    expect(
      await createHub(e, { registry })
        .listEvents(["pending", "parked", "delivered", "ignored"])
        .then((r) => r.filter((x) => x.id === "stripe:evt_bad")),
    ).toEqual([]);
  });

  it("applies a duplicate event once", async () => {
    const { app, deliveries, env: e } = hubWith();
    const { reference } = await seedCheckout(A, "stripe", { subscriptionRef: null });
    await db.insert(t.subscriptions).values({
      provider: "stripe",
      subscriptionRef: `sub_dup_${reference}`,
      customerRef: "cus_d",
      product: A,
      orgId: "org_dup",
      planKey: "firm",
      status: "active",
      periodEnd: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const event = {
      id: `evt_dup_${reference}`,
      type: "invoice.payment_failed",
      created: 1_800_000_000,
      data: {
        object: {
          id: "in_1",
          parent: { subscription_details: { subscription: `sub_dup_${reference}` } },
        },
      },
    };
    const first = await (await app.fetch(await stripeRequest(event), e)).json();
    const second = await (await app.fetch(await stripeRequest(event), e)).json();
    expect(first).toMatchObject({ results: ["delivered"] });
    expect(second).toMatchObject({ results: ["duplicate"] });
    expect(deliveries).toHaveLength(1);
    expect(delivered(deliveries[0] as Delivery)).toMatchObject({
      type: "subscription.payment_failed",
      orgId: "org_dup",
    });
  });

  it("parks events for an unknown product or org and lists them for the operator", async () => {
    const { app, deliveries, env: e } = hubWith();
    const { reference } = await seedCheckout("retired-product", "stripe");
    await app.fetch(
      await stripeRequest({
        id: `evt_ghost_${reference}`,
        type: "checkout.session.completed",
        data: { object: { client_reference_id: reference } },
      }),
      e,
    );
    await app.fetch(
      await stripeRequest({
        id: `evt_nobody_${reference}`,
        type: "customer.subscription.deleted",
        data: { object: { id: "sub_nobody" } },
      }),
      e,
    );
    expect(deliveries).toHaveLength(0);
    const list = (await (
      await app.fetch(
        new Request("https://hub.test/admin/events?status=parked", {
          headers: { authorization: "Bearer admin-test-token" },
        }),
        e,
      )
    ).json()) as { events: { id: string; lastError: string }[] };
    expect(list.events.find((x) => x.id === `stripe:evt_ghost_${reference}`)?.lastError).toBe(
      "unknown product",
    );
    expect(list.events.some((x) => x.id === `stripe:evt_nobody_${reference}`)).toBe(true);
    expect((await app.fetch(new Request("https://hub.test/admin/events"), e)).status).toBe(401);
  });
});

describe("paystack webhooks", () => {
  it("accepts x-paystack-signature, rejects bad or unverified schemes, applies duplicates once", async () => {
    const { app, deliveries, env: e } = hubWith();
    const { reference, orgId } = await seedCheckout(A, "paystack");
    const event = {
      event: "charge.success",
      data: {
        id: 991,
        reference,
        amount: 10000000,
        currency: "NGN",
        paid_at: "2026-12-01T10:00:00.000Z",
        customer: { customer_code: "CUS_x1" },
        plan: { plan_code: "PLN_firm" },
      },
    };
    expect((await app.fetch(await paystackRequest(event, "sk_test_wrong"), e)).status).toBe(401);
    const unverified = new Request("https://hub.test/webhooks/paystack", {
      method: "POST",
      body: JSON.stringify(event),
      headers: { "paystack-signature": "t=1,v1=abc" },
    });
    expect((await app.fetch(unverified, e)).status).toBe(401);
    expect((await app.fetch(await paystackRequest(event), e)).status).toBe(200);
    expect(
      (await (await app.fetch(await paystackRequest(event), e)).json()) as object,
    ).toMatchObject({ results: ["duplicate"] });
    expect(deliveries).toHaveLength(1);
    expect(delivered(deliveries[0] as Delivery)).toMatchObject({
      type: "checkout.completed",
      orgId,
      planKey: "firm",
      amount: { amountMinor: 10000000, currency: "NGN" },
    });

    // The subscription follows the charge and is linked through the customer; then a failed renewal.
    await app.fetch(
      await paystackRequest({
        event: "subscription.create",
        data: {
          subscription_code: `SUB_${reference}`,
          next_payment_date: "2027-01-01T10:00:00.000Z",
          customer: { customer_code: "CUS_x1" },
          plan: { plan_code: "PLN_firm" },
        },
      }),
      e,
    );
    await app.fetch(
      await paystackRequest({
        event: "invoice.payment_failed",
        data: {
          invoice_code: `INV_${reference}`,
          subscription: { subscription_code: `SUB_${reference}` },
        },
      }),
      e,
    );
    expect(deliveries.map((d) => delivered(d).type)).toEqual([
      "checkout.completed",
      "subscription.started",
      "subscription.payment_failed",
    ]);
    expect(deliveries.every((d) => delivered(d).orgId === orgId)).toBe(true);
  });
});

describe("delivery", () => {
  it("sends each product only its own events, signed with its own secret", async () => {
    const { app, deliveries, env: e } = hubWith();
    const a = await seedCheckout(A, "stripe");
    const b = await seedCheckout(B, "stripe");
    for (const c of [a, b])
      await app.fetch(
        await stripeRequest({
          id: `evt_two_${c.reference}`,
          type: "checkout.session.completed",
          data: {
            object: { client_reference_id: c.reference, amount_total: 9900, currency: "usd" },
          },
        }),
        e,
      );
    const toA = deliveries.filter((d) => d.url.startsWith("https://a.test"));
    const toB = deliveries.filter((d) => d.url.startsWith("https://b.test"));
    expect(toA.map((d) => delivered(d).orgId)).toEqual([a.orgId]);
    expect(toB.map((d) => delivered(d).orgId)).toEqual([b.orgId]);
    expect(await verifyEvent("event-secret-b", toB[0]?.signature, toB[0]?.body ?? "")).toEqual({
      ok: true,
    });
    expect(
      await verifyEvent("event-secret-a", toB[0]?.signature, toB[0]?.body ?? ""),
    ).toMatchObject({ ok: false });
  });

  it("retries with backoff and marks an event undelivered after repeated failures", async () => {
    const { hub, deliveries } = hubWith(500);
    const { reference } = await seedCheckout(A, "stripe");
    const pe = {
      id: `fail_${reference}`,
      kind: "checkout_paid" as const,
      reference,
      subscriptionRef: null,
      customerRef: null,
      providerPlanId: null,
      periodEnd: null,
      amount: null,
      occurredAt: new Date().toISOString(),
    };
    expect(await hub.ingest("stripe", pe)).toBe("retrying");
    for (let i = 1; i < MAX_ATTEMPTS; i++) await hub.deliver(`stripe:${pe.id}`);
    expect(deliveries).toHaveLength(MAX_ATTEMPTS);
    const failed = await hub.listEvents(["failed"]);
    expect(failed.find((x) => x.id === `stripe:${pe.id}`)).toMatchObject({
      attempts: MAX_ATTEMPTS,
      lastError: "product answered 500",
    });
  });
});

describe("fake provider", () => {
  it("runs checkout → pay → confirm → renewal → failed payment → cancellation without keys", async () => {
    const {
      hub,
      app,
      deliveries,
      env: e,
    } = hubWith(200, { FAKE_PROVIDER: "true", HUB_URL: "https://hub.test" });
    const checkout = await hub.createCheckout(A, {
      orgId: "org_life",
      planKey: "firm",
      currency: "USD",
      customerEmail: "o@example.com",
      returnUrl: "https://a.test/api/billing/return",
    });
    expect(checkout.url).toBe(`https://hub.test/fake/checkout/${checkout.reference}`);
    expect((await hub.confirmCheckout(A, checkout.reference)).status).toBe("pending");
    // Another product cannot confirm this product's checkout.
    expect((await hub.confirmCheckout(B, checkout.reference)).status).toBe("unknown");

    const pay = await app.fetch(
      new Request(checkout.url, { method: "POST", body: new URLSearchParams({ outcome: "paid" }) }),
      e,
    );
    expect(pay.status).toBe(303);
    expect(pay.headers.get("location")).toBe(
      `https://a.test/api/billing/return?reference=${checkout.reference}`,
    );
    const confirmed = await hub.confirmCheckout(A, checkout.reference);
    expect(confirmed).toMatchObject({
      status: "paid",
      event: { type: "checkout.completed", orgId: "org_life", planKey: "firm" },
    });
    const sub = confirmed.event?.subscriptionRef ?? "";
    const firstEnd = confirmed.event?.periodEnd ?? "";

    for (const kind of ["renewed", "payment_failed", "will_not_renew"])
      expect(
        (
          await app.fetch(
            new Request("https://hub.test/fake/events", {
              method: "POST",
              body: JSON.stringify({ subscriptionRef: sub, kind }),
            }),
            e,
          )
        ).status,
      ).toBe(200);
    const types = deliveries.map((d) => delivered(d).type);
    expect(types).toEqual([
      "checkout.completed",
      "subscription.renewed",
      "subscription.payment_failed",
      "subscription.will_not_renew",
    ]);
    expect((delivered(deliveries[1] as Delivery).periodEnd ?? "") > firstEnd).toBe(true);
    expect(await hub.getState(A, "org_life")).toMatchObject({
      status: "will_not_renew",
      subscriptionRef: sub,
    });
    expect((await hub.getManageLink(A, "org_life")).url).toBe(
      `https://hub.test/fake/manage/${sub}`,
    );
  });

  it("serves fake routes only when the fake provider is on", async () => {
    const { app, env: e } = hubWith();
    expect((await app.fetch(new Request("https://hub.test/fake/checkout/x"), e)).status).toBe(404);
    expect((await app.fetch(new Request("https://hub.test/anything"), e)).status).toBe(404);
  });
});

describe("registered products", () => {
  const admin = { authorization: "Bearer admin-test-token", "content-type": "application/json" };
  const entry = { ...registry["alpha-desk"], slug: "gamma-desk", name: "Gamma Desk" };

  it("registers a product from its own repository, validates it, and lists it", async () => {
    const app = createHubApp({});
    const e = { ...env, FAKE_PROVIDER: "true" };
    expect(
      (
        await app.fetch(
          new Request("https://hub.test/admin/products/gamma-desk", {
            method: "PUT",
            body: JSON.stringify(entry),
          }),
          e,
        )
      ).status,
    ).toBe(401);
    const bad = await app.fetch(
      new Request("https://hub.test/admin/products/gamma-desk", {
        method: "PUT",
        headers: admin,
        body: JSON.stringify({ ...entry, billing: { ...entry.billing, plans: [] } }),
      }),
      e,
    );
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { problems: string[] }).problems.join(" ")).toMatch(/plans/);
    expect(
      (
        await app.fetch(
          new Request("https://hub.test/admin/products/other", {
            method: "PUT",
            headers: admin,
            body: JSON.stringify(entry),
          }),
          e,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await app.fetch(
          new Request("https://hub.test/admin/products/gamma-desk", {
            method: "PUT",
            headers: admin,
            body: JSON.stringify(entry),
          }),
          e,
        )
      ).status,
    ).toBe(200);
    const list = (await (
      await app.fetch(new Request("https://hub.test/admin/products", { headers: admin }), e)
    ).json()) as { products: { slug: string; plans: string[] }[] };
    expect(list.products).toContainEqual(
      expect.objectContaining({ slug: "gamma-desk", plans: ["firm"] }),
    );
  });

  it("serves only registered products, read from its database", async () => {
    const e = { ...env, FAKE_PROVIDER: "true", HUB_URL: "https://hub.test" };
    const hub = createHub(e, {});
    await expect(
      hub.createCheckout("unregistered-desk", {
        orgId: "o",
        planKey: "firm",
        currency: "USD",
        customerEmail: "a@example.com",
        returnUrl: "https://x.test/r",
      }),
    ).rejects.toThrow(/unknown product/);
    await hub.registerProduct(entry);
    const checkout = await createHub(e, {}).createCheckout("gamma-desk", {
      orgId: "o",
      planKey: "firm",
      currency: "USD",
      customerEmail: "a@example.com",
      returnUrl: "https://x.test/r",
    });
    expect(checkout.url).toContain("/fake/checkout/");
    await hub.removeProduct("gamma-desk");
    expect((await createHub(e, {}).registry())["gamma-desk"]).toBeUndefined();
  });
});
