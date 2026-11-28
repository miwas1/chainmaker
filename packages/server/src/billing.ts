import {
  applyEvent,
  type BillingEvent,
  BillingEventSchema,
  banner,
  type Entitlement,
  effectivePlan,
  entitlement,
  type HubClient,
  type Notice,
  type OrgPlan,
  SIGNATURE_HEADER,
  trialEndingSoon,
  trialPlan,
  verifyEvent,
} from "@kit/billing";
import type { ProductConfig } from "@kit/core";
import type { Mailer } from "./auth/mailer";
import { createOrgData, listBillingOrgs, type OrgData } from "./data";
import type { KitEnv } from "./env";
import type { createLogger } from "./logger";
import { currentPeriod } from "./runs";

export interface BillingOptions {
  /** The hub client. Default: the BILLING service binding. Tests pass a fake. */
  hub?: (env: KitEnv) => HubClient | null;
  /** Clock, for tests. */
  now?: () => Date;
}

type Logger = ReturnType<typeof createLogger>;

const NOTICE_TEXT: Record<
  Notice,
  (product: string, plan: OrgPlan) => { subject: string; text: string }
> = {
  trial_ending: (product, plan) => ({
    subject: `Your ${product} trial ends soon`,
    text: `Your ${product} trial ends on ${plan.trialEndsAt?.slice(0, 10)}. Choose a plan under Billing to keep starting new runs. Your data stays available either way.`,
  }),
  payment_failed: (product, plan) => ({
    subject: `A ${product} payment failed`,
    text: `A payment for ${product} failed. Update your payment details under Billing before ${plan.graceEndsAt?.slice(0, 10)} to keep full access.`,
  }),
  plan_changed: (product, plan) => ({
    subject: `Your ${product} plan has changed`,
    text: plan.cancelAtPeriodEnd
      ? `Your ${product} plan will not renew. Full access continues until ${plan.periodEnd?.slice(0, 10)}.`
      : `Your ${product} plan is now ${plan.planKey ?? "trial"} (${plan.status.replace("_", " ")}).`,
  }),
  read_only: (product) => ({
    subject: `${product} is now read-only`,
    text: `${product} is now read-only for your organisation. You can still sign in, view and export everything. Choose a plan under Billing to start new runs.`,
  }),
};

/** Once per state: a notice key includes the state it is about. */
function noticeKey(notice: Notice, plan: OrgPlan): string {
  switch (notice) {
    case "trial_ending":
      return `trial_ending:${plan.trialEndsAt}`;
    case "payment_failed":
      return `payment_failed:${plan.graceEndsAt}`;
    case "read_only":
      return `read_only:${plan.readOnlyReason}`;
    case "plan_changed":
      return `plan_changed:${plan.planKey}:${plan.status}:${plan.cancelAtPeriodEnd}:${plan.periodEnd}`;
  }
}

/**
 * Product-side billing (docs/BUILD_SPEC.md, section 13.4): the org's plan with lazy
 * transitions, entitlement checks, applying hub events once, notices and the daily job.
 * Without `billing` in product.config.ts every org has full access and no plan.
 */
export function createBilling(
  config: ProductConfig,
  deps: { mailerFor: (env: KitEnv) => Mailer; log: Logger; options?: BillingOptions },
) {
  const billingConfig = config.billing;
  const now = deps.options?.now ?? (() => new Date());
  const hubFor = deps.options?.hub ?? ((env: KitEnv) => env.BILLING ?? null);

  async function notify(
    env: KitEnv,
    data: OrgData,
    notices: Notice[],
    plan: OrgPlan,
    sent: string[],
  ) {
    const fresh = notices.filter((n) => !sent.includes(noticeKey(n, plan)));
    if (fresh.length === 0) return sent;
    const owners = await data.members.ownerEmails();
    const mailer = deps.mailerFor(env);
    for (const notice of fresh) {
      const { subject, text } = NOTICE_TEXT[notice](config.name, plan);
      for (const to of owners) await mailer.send({ to, subject, text });
      deps.log.info("billing.notice", { orgId: data.orgId, notice, recipients: owners.length });
    }
    return [...sent, ...fresh.map((n) => noticeKey(n, plan))];
  }

  /** The org's current plan (a trial is created on first use); time-based changes are saved. */
  async function plan(env: KitEnv, data: OrgData): Promise<OrgPlan | null> {
    if (!billingConfig) return null;
    const stored = await data.billing.get();
    if (!stored) {
      const trial = trialPlan(billingConfig, now());
      await data.billing.put(trial);
      await data.audit.write({
        userId: null,
        action: "billing.trial_started",
        targetType: "org_plan",
        detail: { days: billingConfig.trial.days },
      });
      return trial;
    }
    const { noticesSent, ...current } = stored;
    const { plan: next, changed } = effectivePlan(current, now());
    if (changed) {
      const sent = await notify(env, data, ["read_only"], next, noticesSent);
      await data.billing.put(next, sent);
      await data.audit.write({
        userId: null,
        action: "billing.status_changed",
        targetType: "org_plan",
        detail: { from: current.status, to: next.status, reason: next.readOnlyReason },
      });
      deps.log.info("billing.status_changed", {
        orgId: data.orgId,
        from: current.status,
        to: next.status,
      });
    }
    return next;
  }

  async function usage(data: OrgData) {
    const period = currentPeriod(now());
    return data.runs.countSince(period.from, period.to);
  }

  /** What the org may do now, or null when the product has no billing. */
  async function entitlementFor(
    env: KitEnv,
    data: OrgData,
  ): Promise<(Entitlement & { plan: OrgPlan }) | null> {
    const p = await plan(env, data);
    if (!p) return null;
    return { ...entitlement(p, await usage(data)), plan: p };
  }

  /** Why a run (or import, or invitation) may not start now; null when it may. */
  async function blockedReason(
    env: KitEnv,
    data: OrgData,
    action: "run" | "import" | "invite",
  ): Promise<string | null> {
    const e = await entitlementFor(env, data);
    if (!e) return null;
    if (e.readOnly) return e.blockedReason;
    if (action === "run" && e.overLimit) return e.blockedReason;
    if (action === "invite") {
      const seats = e.plan.limits.seats ?? null;
      if (seats !== null && (await data.members.seatsUsed()) >= seats)
        return `Your plan includes ${seats} seat${seats === 1 ? "" : "s"}. Choose a larger plan to invite more people.`;
    }
    return null;
  }

  /** Applies one verified event, once. */
  async function apply(
    env: KitEnv,
    data: OrgData,
    event: BillingEvent,
  ): Promise<{ applied: boolean }> {
    if (!billingConfig) return { applied: false };
    if (!(await data.billing.markEventApplied(event.id, event.type))) return { applied: false };
    const current = (await plan(env, data)) ?? trialPlan(billingConfig, now());
    const stored = await data.billing.get();
    const result = applyEvent(current, event, billingConfig, now());
    const sent = await notify(env, data, result.notices, result.plan, stored?.noticesSent ?? []);
    await data.billing.put(result.plan, sent);
    if (result.payment) await data.billing.recordPayment(result.payment);
    await data.audit.write({
      userId: null,
      action: "billing.event_applied",
      targetType: "billing_event",
      targetId: event.id,
      detail: { type: event.type, status: result.plan.status, planKey: result.plan.planKey },
    });
    deps.log.info("billing.event_applied", {
      orgId: data.orgId,
      eventId: event.id,
      type: event.type,
    });
    return { applied: true };
  }

  /** POST /api/billing/events from the hub: signature, freshness, product, then apply once. */
  async function receive(
    env: KitEnv,
    request: Request,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const raw = await request.text();
    const check = await verifyEvent(
      env.HUB_EVENT_SECRET,
      request.headers.get(SIGNATURE_HEADER),
      raw,
      Math.floor(now().getTime() / 1000),
    );
    if (!check.ok) {
      deps.log.warn("billing.event_rejected", { reason: check.reason });
      return { status: 401, body: { error: "invalid_signature", reason: check.reason } };
    }
    let parsed: BillingEvent;
    try {
      parsed = BillingEventSchema.parse(JSON.parse(raw));
    } catch {
      return { status: 400, body: { error: "invalid_event" } };
    }
    if (parsed.product !== config.slug) {
      deps.log.warn("billing.event_rejected", { reason: "wrong_product", eventId: parsed.id });
      return { status: 400, body: { error: "wrong_product" } };
    }
    const result = await apply(env, createOrgData(env, parsed.orgId), parsed);
    return { status: 200, body: { ok: true, applied: result.applied } };
  }

  /**
   * Daily job: save time-based changes, send trial-ending notices and correct drift against
   * the provider (through the hub) for provider-sourced plans. Every correction is logged.
   */
  async function daily(env: KitEnv): Promise<{ orgs: number; corrected: number }> {
    if (!billingConfig) return { orgs: 0, corrected: 0 };
    const hub = hubFor(env);
    let corrected = 0;
    const orgs = await listBillingOrgs(env);
    for (const orgId of orgs) {
      const data = createOrgData(env, orgId);
      try {
        const current = await plan(env, data);
        if (!current) continue;
        if (trialEndingSoon(current, now())) {
          const stored = await data.billing.get();
          const sent = await notify(
            env,
            data,
            ["trial_ending"],
            current,
            stored?.noticesSent ?? [],
          );
          await data.billing.put(current, sent);
        }
        if (!hub || current.source !== "provider" || !current.subscriptionRef) continue;
        const state = await hub.getState(orgId);
        const drift =
          (state.status === "ended" && current.status !== "read_only") ||
          (state.status === "past_due" && current.status === "active") ||
          (state.status === "active" &&
            state.periodEnd !== null &&
            (current.periodEnd ?? "") < state.periodEnd) ||
          (state.status === "will_not_renew" && !current.cancelAtPeriodEnd);
        if (!drift) continue;
        const type =
          state.status === "ended"
            ? "subscription.ended"
            : state.status === "past_due"
              ? "subscription.payment_failed"
              : state.status === "will_not_renew"
                ? "subscription.will_not_renew"
                : "subscription.renewed";
        await apply(env, data, {
          id: `reconcile:${orgId}:${now().toISOString().slice(0, 10)}:${type}`,
          type,
          product: config.slug,
          orgId,
          occurredAt: now().toISOString(),
          provider: current.provider ?? "fake",
          planKey: state.planKey ?? current.planKey,
          oneOffKey: null,
          periodEnd: state.periodEnd,
          reference: null,
          subscriptionRef: state.subscriptionRef ?? current.subscriptionRef,
          amount: null,
        });
        corrected++;
        await data.audit.write({
          userId: null,
          action: "billing.reconciled",
          targetType: "org_plan",
          detail: { type },
        });
        deps.log.info("billing.reconciled", { orgId, type });
      } catch (error) {
        deps.log.error("billing.daily_failed", {
          orgId,
          error: error instanceof Error ? error.name : "unknown",
        });
      }
    }
    return { orgs: orgs.length, corrected };
  }

  /** Sets a plan by hand (bank transfer, pilot): full plan limits until the given date. */
  async function setManual(
    env: KitEnv,
    data: OrgData,
    args: { planKey: string; until: string; note: string },
  ) {
    const def = billingConfig?.plans.find((p) => p.key === args.planKey);
    if (!billingConfig || !def) return null;
    const current = (await plan(env, data)) ?? trialPlan(billingConfig, now());
    const next: OrgPlan = {
      ...current,
      planKey: def.key,
      status: "manual",
      limits: def.limits,
      source: "manual",
      periodEnd: new Date(args.until).toISOString(),
      graceEndsAt: null,
      cancelAtPeriodEnd: false,
      readOnlyReason: null,
      note: args.note,
    };
    const stored = await data.billing.get();
    const sent = await notify(env, data, ["plan_changed"], next, stored?.noticesSent ?? []);
    await data.billing.put(next, sent);
    await data.audit.write({
      userId: null,
      action: "billing.manual_plan",
      targetType: "org_plan",
      detail: { planKey: def.key, until: next.periodEnd },
    });
    return next;
  }

  return {
    enabled: Boolean(billingConfig),
    config: billingConfig,
    hubFor,
    now,
    plan,
    usage,
    entitlementFor,
    blockedReason,
    apply,
    receive,
    daily,
    setManual,
    banner: (p: OrgPlan) => banner(p, now()),
  };
}

export type Billing = ReturnType<typeof createBilling>;
