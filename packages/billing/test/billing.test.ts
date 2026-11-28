import { BillingConfigSchema } from "@kit/core";
import { describe, expect, it } from "vitest";
import {
  applyEvent,
  type BillingEvent,
  BillingEventSchema,
  banner,
  effectivePlan,
  entitlement,
  signEvent,
  trialPlan,
  verifyEvent,
} from "../src";

const config = BillingConfigSchema.parse({
  trial: { days: 14, limits: { runsPerPeriod: 20 } },
  graceDays: 7,
  plans: [
    {
      key: "firm",
      name: "Firm",
      interval: "monthly",
      limits: { runsPerPeriod: 300, seats: 5 },
      prices: [{ currency: "USD", amountMinor: 9900, provider: "stripe" }],
    },
  ],
  oneOff: [
    {
      key: "pilot",
      name: "Pilot",
      prices: [{ currency: "NGN", amountMinor: 50000000, provider: "paystack" }],
      grants: { plan: "firm", days: 30 },
    },
  ],
});
const day = 86_400_000;
const t0 = new Date("2026-12-01T00:00:00Z");
const at = (days: number) => new Date(t0.getTime() + days * day);
const ev = (type: BillingEvent["type"], extra: Partial<BillingEvent> = {}): BillingEvent =>
  BillingEventSchema.parse({
    id: `${type}-${Math.random()}`,
    type,
    product: "p",
    orgId: "o",
    occurredAt: t0.toISOString(),
    provider: "fake",
    ...extra,
  });

describe("plan state", () => {
  it("lives through trial → paid → renewal → failed payment → read-only", () => {
    let plan = trialPlan(config, t0);
    expect(plan.status).toBe("trialing");
    expect(effectivePlan(plan, at(15)).plan).toMatchObject({
      status: "read_only",
      readOnlyReason: "trial_ended",
    });

    plan = applyEvent(
      plan,
      ev("checkout.completed", {
        planKey: "firm",
        subscriptionRef: "sub_1",
        periodEnd: at(30).toISOString(),
        amount: { amountMinor: 9900, currency: "USD" },
      }),
      config,
      at(5),
    ).plan;
    expect(plan).toMatchObject({
      status: "active",
      planKey: "firm",
      limits: { runsPerPeriod: 300 },
      periodEnd: at(30).toISOString(),
    });

    plan = applyEvent(
      plan,
      ev("subscription.renewed", { subscriptionRef: "sub_1", periodEnd: at(60).toISOString() }),
      config,
      at(30),
    ).plan;
    expect(plan.periodEnd).toBe(at(60).toISOString());
    // A late, older renewal never moves the period back.
    plan = applyEvent(
      plan,
      ev("subscription.renewed", { subscriptionRef: "sub_1", periodEnd: at(30).toISOString() }),
      config,
      at(31),
    ).plan;
    expect(plan.periodEnd).toBe(at(60).toISOString());

    const failed = applyEvent(
      plan,
      ev("subscription.payment_failed", { subscriptionRef: "sub_1" }),
      config,
      at(60),
    );
    expect(failed.notices).toEqual(["payment_failed"]);
    expect(failed.plan).toMatchObject({ status: "past_due", graceEndsAt: at(67).toISOString() });
    expect(effectivePlan(failed.plan, at(66)).plan.status).toBe("past_due");
    expect(effectivePlan(failed.plan, at(67)).plan).toMatchObject({
      status: "read_only",
      readOnlyReason: "grace_ended",
    });
  });

  it("keeps access after cancellation until the period ends", () => {
    let plan = applyEvent(
      trialPlan(config, t0),
      ev("checkout.completed", {
        planKey: "firm",
        subscriptionRef: "sub_1",
        periodEnd: at(30).toISOString(),
      }),
      config,
      t0,
    ).plan;
    plan = applyEvent(
      plan,
      ev("subscription.will_not_renew", { subscriptionRef: "sub_1" }),
      config,
      at(3),
    ).plan;
    expect(effectivePlan(plan, at(29)).plan.status).toBe("active");
    expect(banner(plan, at(29))?.kind).toBe("ending");
    expect(effectivePlan(plan, at(30)).plan).toMatchObject({
      status: "read_only",
      readOnlyReason: "subscription_ended",
    });
  });

  it("is idempotent and ignores events for another subscription", () => {
    const start = applyEvent(
      trialPlan(config, t0),
      ev("checkout.completed", {
        planKey: "firm",
        subscriptionRef: "sub_1",
        periodEnd: at(30).toISOString(),
      }),
      config,
      t0,
    ).plan;
    const failed = ev("subscription.payment_failed", { subscriptionRef: "sub_1" });
    const once = applyEvent(start, failed, config, at(30)).plan;
    expect(applyEvent(once, failed, config, at(31)).plan).toEqual(once);
    expect(
      applyEvent(start, ev("subscription.ended", { subscriptionRef: "sub_old" }), config, at(2))
        .plan,
    ).toEqual(start);
  });

  it("grants a one-off pilot's plan for its days", () => {
    const { plan, payment } = applyEvent(
      trialPlan(config, t0),
      ev("payment.succeeded", {
        oneOffKey: "pilot",
        amount: { amountMinor: 50000000, currency: "NGN" },
      }),
      config,
      t0,
    );
    expect(plan).toMatchObject({
      status: "active",
      planKey: "firm",
      periodEnd: at(30).toISOString(),
    });
    expect(payment).toMatchObject({ kind: "one_off", amountMinor: 50000000, currency: "NGN" });
    expect(effectivePlan(plan, at(31)).plan.status).toBe("read_only");
  });

  it("blocks new runs when read-only or over the limit, never viewing", () => {
    const trial = trialPlan(config, t0);
    expect(entitlement(trial, { runs: 16, pages: 0 })).toMatchObject({
      readOnly: false,
      nearLimit: true,
      blockedReason: null,
    });
    expect(entitlement(trial, { runs: 20, pages: 0 }).blockedReason).toMatch(/allowance/);
    expect(entitlement(effectivePlan(trial, at(20)).plan, { runs: 0, pages: 0 })).toMatchObject({
      readOnly: true,
      blockedReason: expect.stringMatching(/trial has ended/),
    });
  });
});

describe("event signatures", () => {
  it("accepts a fresh, correctly signed body and rejects tampering, staleness and other secrets", async () => {
    const body = JSON.stringify({ id: "e1" });
    const now = 1_800_000_000;
    const header = await signEvent("secret-a", body, now);
    expect(await verifyEvent("secret-a", header, body, now + 10)).toEqual({ ok: true });
    expect(await verifyEvent("secret-a", header, `${body} `, now)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
    expect(await verifyEvent("secret-b", header, body, now)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
    expect(await verifyEvent("secret-a", header, body, now + 301)).toEqual({
      ok: false,
      reason: "stale",
    });
    expect(await verifyEvent("secret-a", null, body, now)).toEqual({
      ok: false,
      reason: "missing",
    });
    expect(await verifyEvent("secret-a", "garbage", body, now)).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(await verifyEvent(undefined, header, body, now)).toEqual({
      ok: false,
      reason: "no_secret",
    });
  });
});
