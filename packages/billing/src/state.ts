import type { BillingConfig, Limits } from "@kit/core";
import type { BillingEvent, ProviderName } from "./events";

/** One row per org (docs/BUILD_SPEC.md, section 13.4). */
export type PlanStatus = "trialing" | "active" | "past_due" | "read_only" | "manual";

export interface OrgPlan {
  planKey: string | null;
  status: PlanStatus;
  limits: Limits;
  source: "trial" | "provider" | "manual";
  provider: ProviderName | null;
  subscriptionRef: string | null;
  currency: string | null;
  /** Paid-up until (provider plans) or the date a manual plan ends. */
  periodEnd: string | null;
  trialEndsAt: string | null;
  graceEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
  readOnlyReason: "trial_ended" | "grace_ended" | "subscription_ended" | "manual_ended" | null;
  note: string | null;
}

export type Notice = "trial_ending" | "payment_failed" | "plan_changed" | "read_only";

export interface PaymentRecord {
  provider: ProviderName;
  reference: string;
  amountMinor: number;
  currency: string;
  kind: "subscription" | "one_off" | "refund";
  status: "succeeded" | "refunded";
  paidAt: string;
}

const DAY = 86_400_000;
const later = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);
const addDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * DAY).toISOString();

export function trialPlan(config: BillingConfig, now: Date): OrgPlan {
  return {
    planKey: null,
    status: "trialing",
    limits: config.trial.limits,
    source: "trial",
    provider: null,
    subscriptionRef: null,
    currency: null,
    periodEnd: null,
    trialEndsAt: addDays(now.toISOString(), config.trial.days),
    graceEndsAt: null,
    cancelAtPeriodEnd: false,
    readOnlyReason: null,
    note: null,
  };
}

/**
 * Time-based transitions, applied whenever a plan is read and by the daily job: a trial or
 * grace period that has run out, a cancelled subscription past its period end, a manual plan
 * past its date. Read-only never removes access to the org's own data.
 */
export function effectivePlan(plan: OrgPlan, now: Date): { plan: OrgPlan; changed: boolean } {
  const t = now.toISOString();
  const readOnly = (reason: OrgPlan["readOnlyReason"]) => ({
    plan: { ...plan, status: "read_only" as const, readOnlyReason: reason },
    changed: true,
  });
  if (plan.status === "trialing" && plan.trialEndsAt && plan.trialEndsAt <= t)
    return readOnly("trial_ended");
  if (plan.status === "past_due" && plan.graceEndsAt && plan.graceEndsAt <= t)
    return readOnly("grace_ended");
  if (plan.status === "active" && plan.cancelAtPeriodEnd && plan.periodEnd && plan.periodEnd <= t)
    return readOnly("subscription_ended");
  if (plan.status === "manual" && plan.periodEnd && plan.periodEnd <= t)
    return readOnly("manual_ended");
  return { plan, changed: false };
}

/**
 * Applies one billing event. Pure and idempotent: the same event applied twice gives the same
 * plan. Period ends only move forward, and events for a different subscription than the
 * current one are ignored, so late or out-of-order deliveries cannot undo newer state.
 */
export function applyEvent(
  current: OrgPlan,
  event: BillingEvent,
  config: BillingConfig,
  now: Date,
): { plan: OrgPlan; notices: Notice[]; payment: PaymentRecord | null } {
  const plan = { ...current };
  const notices: Notice[] = [];
  const pay = (
    kind: PaymentRecord["kind"],
    status: PaymentRecord["status"] = "succeeded",
  ): PaymentRecord | null =>
    event.amount
      ? {
          provider: event.provider,
          reference: event.reference ?? event.id,
          amountMinor: event.amount.amountMinor,
          currency: event.amount.currency,
          kind,
          status,
          paidAt: event.occurredAt,
        }
      : null;
  const otherSubscription =
    event.subscriptionRef !== null &&
    plan.subscriptionRef !== null &&
    event.subscriptionRef !== plan.subscriptionRef;

  const activate = (planKey: string, periodEnd: string | null) => {
    const def = config.plans.find((p) => p.key === planKey);
    if (!def) return false;
    if (plan.planKey !== planKey || plan.status !== "active") notices.push("plan_changed");
    Object.assign(plan, {
      planKey,
      status: "active",
      limits: def.limits,
      source: "provider",
      provider: event.provider,
      subscriptionRef: event.subscriptionRef ?? plan.subscriptionRef,
      currency: event.amount?.currency ?? plan.currency,
      periodEnd:
        plan.subscriptionRef && otherSubscription ? periodEnd : later(plan.periodEnd, periodEnd),
      graceEndsAt: null,
      cancelAtPeriodEnd: false,
      readOnlyReason: null,
    } satisfies Partial<OrgPlan>);
    return true;
  };

  switch (event.type) {
    case "checkout.completed":
    case "payment.succeeded": {
      if (event.planKey) {
        activate(event.planKey, event.periodEnd);
        return {
          plan,
          notices,
          payment: event.type === "checkout.completed" ? pay("subscription") : null,
        };
      }
      const oneOff = config.oneOff.find((o) => o.key === event.oneOffKey);
      if (oneOff?.grants) {
        const until = addDays(event.occurredAt, oneOff.grants.days);
        const def = config.plans.find((p) => p.key === oneOff.grants?.plan);
        if (def) {
          if (plan.status !== "active") notices.push("plan_changed");
          Object.assign(plan, {
            planKey: def.key,
            status: "active",
            limits: def.limits,
            source: "provider",
            provider: event.provider,
            currency: event.amount?.currency ?? plan.currency,
            periodEnd: later(plan.periodEnd, until),
            cancelAtPeriodEnd: plan.subscriptionRef === null ? true : plan.cancelAtPeriodEnd,
            graceEndsAt: null,
            readOnlyReason: null,
          } satisfies Partial<OrgPlan>);
        }
      }
      return { plan, notices, payment: pay("one_off") };
    }
    case "subscription.started":
      if (event.planKey) activate(event.planKey, event.periodEnd);
      return { plan, notices, payment: null };
    case "subscription.renewed": {
      if (otherSubscription) return { plan: current, notices: [], payment: null };
      activate(event.planKey ?? plan.planKey ?? "", event.periodEnd);
      return { plan, notices, payment: pay("subscription") };
    }
    case "subscription.payment_failed": {
      if (otherSubscription) return { plan: current, notices: [], payment: null };
      if (plan.status === "active") {
        plan.status = "past_due";
        plan.graceEndsAt = new Date(now.getTime() + config.graceDays * DAY).toISOString();
        notices.push("payment_failed");
      }
      return { plan, notices, payment: null };
    }
    case "subscription.will_not_renew":
      if (otherSubscription) return { plan: current, notices: [], payment: null };
      if (!plan.cancelAtPeriodEnd) notices.push("plan_changed");
      plan.cancelAtPeriodEnd = true;
      if (event.periodEnd) plan.periodEnd = later(plan.periodEnd, event.periodEnd);
      return { plan, notices, payment: null };
    case "subscription.ended":
      if (otherSubscription) return { plan: current, notices: [], payment: null };
      if (plan.status !== "read_only") notices.push("read_only");
      Object.assign(plan, {
        status: "read_only",
        readOnlyReason: "subscription_ended",
        cancelAtPeriodEnd: false,
      });
      return { plan, notices, payment: null };
    case "payment.refunded":
      return { plan, notices, payment: pay(event.planKey ? "subscription" : "refund", "refunded") };
  }
}

export interface Usage {
  runs: number;
  pages: number;
}

export interface Entitlement {
  status: PlanStatus;
  readOnly: boolean;
  /** Why new work is blocked, in plain language; null when it is allowed. */
  blockedReason: string | null;
  nearLimit: boolean;
  overLimit: boolean;
}

/** What the org may do now. Viewing and exporting are always allowed. */
export function entitlement(plan: OrgPlan, usage: Usage): Entitlement {
  const runs = plan.limits.runsPerPeriod ?? null;
  const pages = plan.limits.pagesPerPeriod ?? null;
  const over = (u: number, l: number | null) => l !== null && u >= l;
  const near = (u: number, l: number | null) => l !== null && l > 0 && u / l >= 0.8;
  const overLimit = over(usage.runs, runs) || over(usage.pages, pages);
  const readOnly = plan.status === "read_only";
  const reasons: Record<string, string> = {
    trial_ended:
      "The free trial has ended. Choose a plan to start new runs; your data stays available.",
    grace_ended:
      "Payment is overdue, so the account is read-only. Update your payment to start new runs.",
    subscription_ended:
      "The subscription has ended. Choose a plan to start new runs; your data stays available.",
    manual_ended: "The plan has ended. Contact us or choose a plan to start new runs.",
  };
  return {
    status: plan.status,
    readOnly,
    blockedReason: readOnly
      ? (reasons[plan.readOnlyReason ?? ""] ?? "The account is read-only.")
      : overLimit
        ? "This period's run or page allowance is used up. It resets at the start of next month."
        : null,
    nearLimit: near(usage.runs, runs) || near(usage.pages, pages),
    overLimit,
  };
}

/** The banner the app shows, if any. */
export function banner(
  plan: OrgPlan,
  now: Date,
): { kind: "trial_ending" | "past_due" | "read_only" | "ending"; until: string | null } | null {
  if (plan.status === "read_only") return { kind: "read_only", until: null };
  if (plan.status === "past_due") return { kind: "past_due", until: plan.graceEndsAt };
  if (
    plan.status === "trialing" &&
    plan.trialEndsAt &&
    Date.parse(plan.trialEndsAt) - now.getTime() <= 3 * DAY
  )
    return { kind: "trial_ending", until: plan.trialEndsAt };
  if (plan.status === "active" && plan.cancelAtPeriodEnd)
    return { kind: "ending", until: plan.periodEnd };
  return null;
}

/** Trial ending notices go out once, three days before the end. */
export function trialEndingSoon(plan: OrgPlan, now: Date): boolean {
  if (plan.status !== "trialing" || !plan.trialEndsAt) return false;
  const left = Date.parse(plan.trialEndsAt) - now.getTime();
  return left > 2 * DAY && left <= 3 * DAY;
}
