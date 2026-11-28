import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api, postJson } from "./api";
import { Badge, Button, Card, ErrorState, Spinner } from "./components/primitives";
import { formatPrice } from "./public";
import type { AppInfo } from "./types";

interface Offer {
  key: string;
  name: string;
  interval?: string;
  limits?: Record<string, number | null>;
  grants?: { plan: string; days: number } | null;
  prices: { currency: string; amountMinor: number }[];
}

interface BillingInfo {
  enabled: boolean;
  plan: {
    planKey: string | null;
    status: string;
    limits: Record<string, number | null>;
    periodEnd: string | null;
    trialEndsAt: string | null;
    graceEndsAt: string | null;
    cancelAtPeriodEnd: boolean;
    source: string;
    note: string | null;
  } | null;
  entitlement: { readOnly: boolean; blockedReason: string | null } | null;
  usage: { runs: number; pages: number; seats: number };
  currency: string;
  plans: Offer[];
  oneOff: Offer[];
  payments: {
    id: string;
    provider: string;
    reference: string;
    amountMinor: number;
    currency: string;
    kind: string;
    status: string;
    paidAt: string;
  }[];
  canManage: boolean;
}

const STATUS: Record<
  string,
  { label: string; tone: "good" | "warn" | "bad" | "neutral" | "accent" }
> = {
  trialing: { label: "Free trial", tone: "accent" },
  active: { label: "Active", tone: "good" },
  past_due: { label: "Payment overdue", tone: "warn" },
  read_only: { label: "Read-only", tone: "bad" },
  manual: { label: "Active (invoiced)", tone: "good" },
};

const date = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString(undefined, {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : "—";
const LIMIT_LABEL: Record<string, string> = {
  runsPerPeriod: "Runs this month",
  pagesPerPeriod: "Pages this month",
  seats: "Seats",
};

/** Owners only: plan, usage, renewal, payments, plan chooser and the provider's manage page. */
export function BillingView({ app }: { app: AppInfo }) {
  const info = useQuery({ queryKey: ["billing"], queryFn: () => api<BillingInfo>("/billing") });
  const returned = new URLSearchParams(window.location.search).get("checkout");
  const [currency, setCurrency] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  if (app.user.role !== "owner")
    return (
      <ErrorState
        title="Owners only"
        message="Ask an owner of your organisation to manage billing."
      />
    );
  if (info.isLoading) return <Spinner />;
  if (info.error || !info.data)
    return <ErrorState message={(info.error as Error)?.message ?? "Billing is unavailable."} />;
  const data = info.data;
  if (!data.enabled)
    return <ErrorState title="No billing" message="This product has no paid plans." />;
  const plan = data.plan;
  const chosen = currency ?? data.currency;
  const currencies = [
    ...new Set([...data.plans, ...data.oneOff].flatMap((o) => o.prices.map((p) => p.currency))),
  ];

  const checkout = async (body: { planKey?: string; oneOffKey?: string }) => {
    setError("");
    setBusy(body.planKey ?? body.oneOffKey ?? null);
    try {
      const res = await api<{ url: string }>(
        "/billing/checkout",
        postJson({ ...body, currency: chosen }),
      );
      window.location.assign(res.url);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };
  const manage = async () => {
    setError("");
    try {
      const res = await api<{ url: string | null }>("/billing/manage", postJson({}));
      if (res.url) window.location.assign(res.url);
      else setError("There is no subscription to manage yet.");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const status = STATUS[plan?.status ?? ""] ?? {
    label: plan?.status ?? "",
    tone: "neutral" as const,
  };
  const usageOf: Record<string, number> = {
    runsPerPeriod: data.usage.runs,
    pagesPerPeriod: data.usage.pages,
    seats: data.usage.seats,
  };

  return (
    <div className="mx-auto grid max-w-5xl gap-6 p-6" data-testid="billing-view">
      {returned === "paid" && (
        <p
          role="status"
          className="rounded border border-[var(--good)] p-3 text-sm text-[var(--good)]"
        >
          Payment confirmed. Thank you.
        </p>
      )}
      {returned === "pending" && (
        <p role="status" className="rounded border border-[var(--warn)] p-3 text-sm">
          The payment is not confirmed yet. This page updates as soon as the provider confirms it.
        </p>
      )}
      {returned === "failed" && (
        <p
          role="status"
          className="rounded border border-[var(--bad)] p-3 text-sm text-[var(--bad)]"
        >
          The payment did not go through. Nothing was charged.
        </p>
      )}
      {error && <ErrorState message={error} />}
      <Card title="Your plan">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-lg font-semibold">
            {data.plans.find((p) => p.key === plan?.planKey)?.name ?? "Free trial"}
          </span>
          <Badge tone={status.tone}>{status.label}</Badge>
          {plan?.status === "trialing" && <span>Trial ends {date(plan.trialEndsAt)}</span>}
          {plan?.status === "past_due" && (
            <span>Update payment before {date(plan.graceEndsAt)}</span>
          )}
          {(plan?.status === "active" || plan?.status === "manual") && (
            <span>
              {plan.cancelAtPeriodEnd || plan.status === "manual" ? "Access until" : "Renews"}{" "}
              {date(plan.periodEnd)}
            </span>
          )}
          {data.canManage && (
            <Button size="sm" className="ml-auto" onClick={() => void manage()}>
              Manage billing
            </Button>
          )}
        </div>
        {data.entitlement?.readOnly && (
          <p className="mt-3 text-sm text-[var(--bad)]">{data.entitlement.blockedReason}</p>
        )}
        <dl className="mt-4 grid grid-cols-3 gap-4 text-sm" data-testid="usage">
          {Object.entries(plan?.limits ?? {})
            .filter(([, v]) => v != null)
            .map(([k, v]) => (
              <div key={k}>
                <dt className="text-[var(--muted)]">{LIMIT_LABEL[k] ?? k}</dt>
                <dd className="text-base font-medium">
                  {usageOf[k] ?? 0} of {v}
                </dd>
              </div>
            ))}
        </dl>
      </Card>

      <Card title="Choose a plan">
        {currencies.length > 1 && (
          <label className="mb-4 flex items-center gap-2 text-sm">
            Pay in
            <select
              value={chosen}
              onChange={(e) => setCurrency(e.target.value)}
              className="h-8 rounded border border-[var(--line)] bg-[var(--bg)] px-2"
            >
              {currencies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="grid grid-cols-3 gap-4" data-testid="plan-chooser">
          {[...data.plans, ...data.oneOff].map((offer) => {
            const price = offer.prices.find((p) => p.currency === chosen);
            const isPlan = Boolean(offer.interval);
            const current =
              isPlan &&
              plan?.planKey === offer.key &&
              (plan.status === "active" || plan.status === "manual");
            return (
              <div
                key={offer.key}
                className="flex flex-col gap-2 rounded-lg border border-[var(--line)] p-4"
              >
                <p className="font-semibold">{offer.name}</p>
                <p className="text-xl font-semibold">
                  {price ? formatPrice(price.amountMinor, price.currency) : "—"}
                  <span className="text-sm font-normal text-[var(--muted)]">
                    {isPlan
                      ? ` / ${offer.interval === "yearly" ? "year" : "month"}`
                      : offer.grants
                        ? ` for ${offer.grants.days} days`
                        : " once"}
                  </span>
                </p>
                <ul className="text-sm text-[var(--muted)]">
                  {Object.entries(offer.limits ?? {})
                    .filter(([, v]) => v != null)
                    .map(([k, v]) => (
                      <li key={k}>
                        {v?.toLocaleString()}{" "}
                        {(LIMIT_LABEL[k] ?? k).toLowerCase().replace(" this month", " a month")}
                      </li>
                    ))}
                </ul>
                <Button
                  className="mt-auto"
                  variant={current ? "ghost" : "primary"}
                  disabled={!price || current || busy !== null}
                  onClick={() =>
                    void checkout(isPlan ? { planKey: offer.key } : { oneOffKey: offer.key })
                  }
                >
                  {current
                    ? "Current plan"
                    : !price
                      ? `Not offered in ${chosen}`
                      : busy === offer.key
                        ? "Opening checkout…"
                        : isPlan
                          ? "Choose"
                          : "Buy"}
                </Button>
              </div>
            );
          })}
        </div>
      </Card>

      <Card title="Payment history">
        {data.payments.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">No payments yet.</p>
        ) : (
          <table className="w-full text-sm" data-testid="payments">
            <thead>
              <tr className="text-left text-xs text-[var(--muted)]">
                <th className="py-1">Date</th>
                <th>Amount</th>
                <th>Type</th>
                <th>Reference</th>
              </tr>
            </thead>
            <tbody>
              {data.payments.map((p) => (
                <tr key={p.id} className="border-t border-[var(--line)]">
                  <td className="py-1">{date(p.paidAt)}</td>
                  <td>
                    {p.status === "refunded" ? "−" : ""}
                    {formatPrice(p.amountMinor, p.currency)}
                  </td>
                  <td>
                    {p.kind === "one_off"
                      ? "One-off"
                      : p.status === "refunded"
                        ? "Refund"
                        : "Subscription"}
                  </td>
                  <td className="font-mono text-xs">{p.reference}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
