import { env, exports } from "cloudflare:workers";
import { bytesFromDataUrl, createTestClient, signedEventRequest } from "@kit/testing";
import { afterEach, describe, expect, it } from "vitest";
import orderPdf from "../../fixtures/cases/k01-clean-pdf/inputs/order-ord-1.pdf?inline";
import aliasesCsv from "../../fixtures/cases/k01-clean-pdf/reference/aliases.csv?raw";
import catalogCsv from "../../fixtures/cases/k01-clean-pdf/reference/catalog.csv?raw";
import { clock, fakeHub, mailbox, runDailyBilling } from "./entry";

const origin = "https://app.test";
const client = createTestClient((url, init) => exports.default.fetch(url, init), { origin });
const SECRET = "test-hub-event-secret";
const DAY = 86_400_000;

interface AppBilling {
  billing: {
    status: string;
    readOnly: boolean;
    blockedReason: string | null;
    banner: { kind: string } | null;
    planKey: string | null;
  };
}
interface BillingView {
  plan: {
    status: string;
    planKey: string | null;
    periodEnd: string | null;
    subscriptionRef: string | null;
    cancelAtPeriodEnd: boolean;
    readOnlyReason: string | null;
  };
  payments: { amountMinor: number }[];
}

afterEach(() => clock.reset());

const nowSeconds = () => Math.floor(clock.now().getTime() / 1000);
const deliver = async (event: unknown, secret = SECRET, at = nowSeconds()) =>
  exports.default.fetch(await signedEventRequest(origin, secret, event, at));
const appInfo = async (session: string) =>
  (await (await client.call("/app", { session })).json()) as AppBilling;
const billingView = async (session: string) =>
  (await (await client.call("/billing", { session })).json()) as BillingView;

async function subscribe(session: string, orgId: string) {
  const res = await client.call("/billing/checkout", {
    ...client.json({ planKey: "firm", currency: "USD" }),
    session,
  });
  expect(res.status).toBe(201);
  const { reference, url } = (await res.json()) as { reference: string; url: string };
  expect(url).toContain(reference);
  // Coming back before paying grants nothing: the redirect alone proves nothing.
  const early = await client.call(`/billing/return?reference=${reference}`, {
    session,
    redirect: "manual",
  });
  expect(early.headers.get("location")).toBe("/billing?checkout=pending");
  expect((await billingView(session)).plan.status).toBe("trialing");
  fakeHub.pay(reference);
  const back = await client.call(`/billing/return?reference=${reference}`, {
    session,
    redirect: "manual",
  });
  expect(back.headers.get("location")).toBe("/billing?checkout=paid");
  const plan = (await billingView(session)).plan;
  expect(plan).toMatchObject({ status: "active", planKey: "firm" });
  return { subscriptionRef: plan.subscriptionRef ?? "", periodEnd: plan.periodEnd ?? "", orgId };
}

describe("billing: the life of a customer (fake hub)", () => {
  it("sign up → trial → pay → renewal → failed payment → read-only after grace, never losing view and export", async () => {
    const { cookie, orgId } = await client.signUpWithOrg("life@example.com", "Life Co");
    expect((await appInfo(cookie)).billing).toMatchObject({ status: "trialing", readOnly: false });

    // A run during the trial, approved and exportable later.
    expect(
      (
        await client.upload(
          "/reference/aliases",
          { file: [{ name: "aliases.csv", bytes: aliasesCsv, type: "text/csv" }] },
          cookie,
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await client.upload(
          "/reference/catalog",
          { file: [{ name: "catalog.csv", bytes: catalogCsv, type: "text/csv" }] },
          cookie,
        )
      ).status,
    ).toBe(201);
    const created = await client.upload(
      "/runs",
      {
        document: [
          { name: "order-ord-1.pdf", bytes: bytesFromDataUrl(orderPdf), type: "application/pdf" },
        ],
      },
      cookie,
    );
    expect(created.status).toBe(201);
    const runId = ((await created.json()) as { id: string }).id;
    await client.waitForRun(runId, cookie);

    const { subscriptionRef, periodEnd } = await subscribe(cookie, orgId);
    expect((await billingView(cookie)).payments).toHaveLength(0); // amounts arrive with provider events

    // Renewal extends the period; a duplicate delivery changes nothing.
    const renewedEnd = new Date(Date.parse(periodEnd) + 30 * DAY).toISOString();
    const renewal = fakeHub.event({
      id: "evt-renew-1",
      type: "subscription.renewed",
      orgId,
      planKey: "firm",
      subscriptionRef,
      periodEnd: renewedEnd,
      amount: { amountMinor: 9900, currency: "USD" },
    });
    expect(await (await deliver(renewal)).json()).toMatchObject({ applied: true });
    expect(await (await deliver(renewal)).json()).toMatchObject({ applied: false });
    const afterRenewal = await billingView(cookie);
    expect(afterRenewal.plan.periodEnd).toBe(renewedEnd);
    expect(afterRenewal.payments).toHaveLength(1);

    // A failed renewal: past due with a banner, full access during the grace period.
    await deliver(
      fakeHub.event({
        id: "evt-fail-1",
        type: "subscription.payment_failed",
        orgId,
        subscriptionRef,
      }),
    );
    expect((await appInfo(cookie)).billing).toMatchObject({
      status: "past_due",
      readOnly: false,
      banner: { kind: "past_due" },
    });
    expect(
      mailbox.sent.some((m) => m.to === "life@example.com" && /payment failed/i.test(m.subject)),
    ).toBe(true);

    clock.advanceDays(8);
    expect((await appInfo(cookie)).billing).toMatchObject({
      status: "read_only",
      readOnly: true,
      banner: { kind: "read_only" },
    });
    expect(mailbox.sent.some((m) => /read-only/i.test(m.subject))).toBe(true);

    // Read-only: view and export yes; new runs, imports and invitations no.
    const blocked = await client.upload(
      "/runs",
      { document: [{ name: "s.pdf", bytes: new Uint8Array([1]), type: "application/pdf" }] },
      cookie,
    );
    expect(blocked.status).toBe(402);
    expect(((await blocked.json()) as { message: string }).message).toMatch(/read-only|overdue/i);
    expect(
      (
        await client.upload(
          "/reference/catalog",
          { file: [{ name: "c.csv", bytes: catalogCsv, type: "text/csv" }] },
          cookie,
        )
      ).status,
    ).toBe(402);
    expect(
      (
        await client.call("/auth/organization/invite-member", {
          ...client.json({ email: "x@example.com", role: "reviewer" }),
          session: cookie,
        })
      ).status,
    ).toBe(402);
    expect((await client.call(`/runs/${runId}`, { session: cookie })).status).toBe(200);
    expect(
      (await client.call(`/runs/${runId}/approve`, { ...client.json({}), session: cookie })).status,
    ).toBe(200);
    const exp = await client.call(`/runs/${runId}/exports`, {
      ...client.json({}),
      session: cookie,
    });
    expect(exp.status).toBe(201);
    expect(
      (
        await client.call(`/exports/${((await exp.json()) as { id: string }).id}`, {
          session: cookie,
        })
      ).status,
    ).toBe(200);

    // Paying again restores access.
    await deliver(
      fakeHub.event({
        id: "evt-renew-2",
        type: "subscription.renewed",
        orgId,
        planKey: "firm",
        subscriptionRef,
        periodEnd: new Date(clock.now().getTime() + 30 * DAY).toISOString(),
      }),
    );
    expect((await appInfo(cookie)).billing).toMatchObject({ status: "active", readOnly: false });
  });

  it("a cancellation keeps access until the period ends", async () => {
    const { cookie, orgId } = await client.signUpWithOrg("cancel@example.com", "Cancel Co");
    const { subscriptionRef, periodEnd } = await subscribe(cookie, orgId);
    await deliver(
      fakeHub.event({
        id: "evt-cancel-1",
        type: "subscription.will_not_renew",
        orgId,
        subscriptionRef,
      }),
    );
    expect((await appInfo(cookie)).billing).toMatchObject({
      status: "active",
      readOnly: false,
      banner: { kind: "ending" },
    });
    clock.advanceDays((Date.parse(periodEnd) - Date.now()) / DAY - 1);
    expect((await appInfo(cookie)).billing.readOnly).toBe(false);
    clock.advanceDays(2);
    expect((await billingView(cookie)).plan).toMatchObject({
      status: "read_only",
      readOnlyReason: "subscription_ended",
    });
  });

  it("the trial ends in read-only, with a notice three days before", async () => {
    const { cookie } = await client.signUpWithOrg("trial@example.com", "Trial Co");
    expect((await appInfo(cookie)).billing.status).toBe("trialing");
    clock.advanceDays(11.5);
    await runDailyBilling(env);
    expect(
      mailbox.sent.filter((m) => m.to === "trial@example.com" && /trial ends soon/.test(m.subject)),
    ).toHaveLength(1);
    await runDailyBilling(env);
    expect(
      mailbox.sent.filter((m) => m.to === "trial@example.com" && /trial ends soon/.test(m.subject)),
    ).toHaveLength(1);
    expect((await appInfo(cookie)).billing.banner?.kind).toBe("trial_ending");
    clock.advanceDays(3);
    expect((await appInfo(cookie)).billing).toMatchObject({
      status: "read_only",
      blockedReason: expect.stringMatching(/trial has ended/),
    });
  });

  it("reconciles drift with the provider every day", async () => {
    const { cookie, orgId } = await client.signUpWithOrg("drift@example.com", "Drift Co");
    const { subscriptionRef } = await subscribe(cookie, orgId);
    fakeHub.setState(orgId, { status: "ended", planKey: "firm", periodEnd: null, subscriptionRef });
    const result = await runDailyBilling(env);
    expect(result.corrected).toBeGreaterThanOrEqual(1);
    expect((await billingView(cookie)).plan.status).toBe("read_only");
    const audit = (await (await client.call("/audit", { session: cookie })).json()) as {
      entries: { action: string }[];
    };
    expect(audit.entries.some((e) => e.action === "billing.reconciled")).toBe(true);
  });
});

describe("billing events from the hub", () => {
  it("rejects a bad signature, a stale timestamp and another product's event", async () => {
    const { orgId } = await client.signUpWithOrg("sig@example.com", "Sig Co");
    const event = fakeHub.event({
      id: "evt-sig-1",
      type: "subscription.payment_failed",
      orgId,
      subscriptionRef: "x",
    });
    expect((await deliver(event, "wrong-secret")).status).toBe(401);
    expect((await deliver(event, SECRET, nowSeconds() - 600)).status).toBe(401);
    expect(
      (
        await exports.default.fetch(
          new Request(`${origin}/api/billing/events`, {
            method: "POST",
            body: JSON.stringify(event),
          }),
        )
      ).status,
    ).toBe(401);
    expect((await deliver({ ...event, id: "evt-sig-2", product: "quote-comparison" })).status).toBe(
      400,
    );
  });
});

describe("manual plans", () => {
  it("lets the operator set a plan by hand with the admin token only", async () => {
    const { cookie, orgId } = await client.signUpWithOrg("manual@example.com", "Manual Co");
    await client.call("/app", { session: cookie });
    const body = {
      orgId,
      planKey: "practice",
      until: "2027-03-31",
      note: "bank transfer ref 4471",
    };
    expect((await client.call("/admin/plan", client.json(body))).status).toBe(401);
    const res = await client.call("/admin/plan", {
      ...client.json(body),
      headers: { authorization: "Bearer test-admin-token", "content-type": "application/json" },
    });
    expect(res.status).toBe(200);
    expect((await billingView(cookie)).plan).toMatchObject({
      status: "manual",
      planKey: "practice",
    });
  });
});
