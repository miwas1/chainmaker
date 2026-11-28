import { safeEqual } from "@kit/billing";
import {
  addInterval,
  emptyEvent,
  hmacHex,
  type ProviderAdapter,
  type ProviderEvent,
} from "./types";

/**
 * Paystack over fetch (https://api.paystack.co, Bearer secret key). Endpoints and request
 * fields follow Paystack's official SDK (@paystack/paystack-sdk 1.2.2, generated from its
 * OpenAPI spec). Paystack's docs site refused automated reads on 2026-11-28, so response
 * field paths and the webhook signature scheme below are UNVERIFIED and must be confirmed in
 * a test-mode run before going live (docs/decisions.md).
 */
const API = "https://api.paystack.co";

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const str = (v: unknown): string | null =>
  typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null;
const iso = (v: unknown): string | null => {
  const s = str(v);
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

export function paystackAdapter(secretKey: string, fetcher: typeof fetch = fetch): ProviderAdapter {
  async function call(method: "GET" | "POST", path: string, body?: Json): Promise<Json> {
    const res = await fetcher(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${secretKey}`, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = obj(await res.json().catch(() => ({})));
    if (!res.ok || json.status === false)
      throw new Error(`paystack ${method} ${path.split("?")[0]} failed (${res.status})`);
    return obj(json.data);
  }

  function interval(i: "monthly" | "yearly" | null) {
    return i === "yearly" ? "annually" : "monthly";
  }

  const mapStatus = (s: string | null) =>
    s === "active"
      ? "active"
      : s === "non-renewing"
        ? "will_not_renew"
        : s === "attention"
          ? "past_due"
          : "ended";

  return {
    id: "paystack",
    async createCheckout(args) {
      if (args.mode === "subscription" && !args.providerPlanId)
        throw new Error("no Paystack plan code for this plan; run billing:sync first");
      const data = await call("POST", "/transaction/initialize", {
        email: args.email,
        amount: args.amountMinor,
        currency: args.currency,
        reference: args.reference,
        callback_url: args.returnUrl,
        ...(args.providerPlanId && args.mode === "subscription"
          ? { plan: args.providerPlanId }
          : {}),
        metadata: JSON.stringify({ kit: args.metadata }),
      });
      const url = str(data.authorization_url);
      if (!url) throw new Error("paystack returned no authorization_url");
      return { url, providerRef: str(data.access_code) };
    },
    async confirmCheckout(args) {
      const data = await call("GET", `/transaction/verify/${encodeURIComponent(args.reference)}`);
      const status = str(data.status);
      if (status !== "success")
        return {
          status: status === "failed" || status === "abandoned" ? "failed" : "pending",
          subscriptionRef: null,
          customerRef: null,
          periodEnd: null,
          amount: null,
        };
      const customer = obj(data.customer);
      const amount =
        typeof data.amount === "number"
          ? { amountMinor: data.amount, currency: str(data.currency) ?? "NGN" }
          : null;
      let subscriptionRef: string | null = null;
      let periodEnd: string | null = null;
      if (args.providerPlanId && customer.id !== undefined) {
        // The subscription is created after the payment; it may not exist yet (webhook links it).
        const list = await fetcher(
          `${API}/subscription?customer=${encodeURIComponent(String(customer.id))}&plan=${encodeURIComponent(args.providerPlanId)}`,
          {
            headers: { authorization: `Bearer ${secretKey}` },
          },
        )
          .then((r) => r.json())
          .catch(() => ({}));
        const first = Array.isArray(obj(list).data) ? obj((obj(list).data as unknown[])[0]) : {};
        subscriptionRef = str(first.subscription_code);
        periodEnd = iso(first.next_payment_date);
      }
      return {
        status: "paid",
        subscriptionRef,
        customerRef: str(customer.customer_code),
        periodEnd: args.providerPlanId
          ? (periodEnd ?? addInterval(new Date(), args.interval))
          : null,
        amount,
      };
    },
    async manageLink(args) {
      const data = await call(
        "GET",
        `/subscription/${encodeURIComponent(args.subscriptionRef)}/manage/link`,
      );
      return str(data.link);
    },
    async getState(args) {
      const data = await call("GET", `/subscription/${encodeURIComponent(args.subscriptionRef)}`);
      return { status: mapStatus(str(data.status)), periodEnd: iso(data.next_payment_date) };
    },
    async verifyWebhook(headers, rawBody) {
      // The long-standing scheme: hex HMAC-SHA512 of the raw body keyed with the secret key.
      const legacy = headers.get("x-paystack-signature");
      if (legacy)
        return safeEqual(await hmacHex("SHA-512", secretKey, rawBody), legacy.trim().toLowerCase());
      // A newer `Paystack-Signature` scheme is described in the spec but could not be read in
      // Paystack's docs; fail closed until it is verified.
      return false;
    },
    parseWebhook(rawBody) {
      const body = obj(JSON.parse(rawBody));
      const event = str(body.event) ?? "unknown";
      const data = obj(body.data);
      const at =
        iso(data.paid_at) ??
        iso(data.created_at) ??
        iso(data.createdAt) ??
        new Date().toISOString();
      const sub = obj(data.subscription);
      const base = (id: string): ProviderEvent => emptyEvent(`${event}:${id}`, at);
      const money =
        typeof data.amount === "number"
          ? { amountMinor: data.amount, currency: str(data.currency) ?? "NGN" }
          : null;
      switch (event) {
        case "charge.success":
          return [
            {
              ...base(str(data.reference) ?? str(data.id) ?? "?"),
              kind: "checkout_paid",
              reference: str(data.reference),
              customerRef: str(obj(data.customer).customer_code),
              providerPlanId: str(obj(data.plan).plan_code) ?? str(data.plan),
              amount: money,
            },
          ];
        case "subscription.create":
          return [
            {
              ...base(str(data.subscription_code) ?? "?"),
              kind: "subscription_created",
              subscriptionRef: str(data.subscription_code),
              customerRef: str(obj(data.customer).customer_code),
              providerPlanId: str(obj(data.plan).plan_code),
              periodEnd: iso(data.next_payment_date),
            },
          ];
        case "invoice.update": {
          const paid = data.paid === true || str(data.status) === "success";
          return [
            {
              ...base(
                `${str(data.invoice_code) ?? str(data.id) ?? "?"}:${paid ? "paid" : str(data.status)}`,
              ),
              kind: paid ? "renewed" : "ignored",
              subscriptionRef: str(sub.subscription_code),
              periodEnd: iso(sub.next_payment_date),
              amount: money,
              reference: str(obj(data.transaction).reference),
            },
          ];
        }
        case "invoice.payment_failed":
          return [
            {
              ...base(str(data.invoice_code) ?? str(data.id) ?? "?"),
              kind: "payment_failed",
              subscriptionRef: str(sub.subscription_code),
            },
          ];
        case "subscription.not_renew":
          return [
            {
              ...base(str(data.subscription_code) ?? "?"),
              kind: "will_not_renew",
              subscriptionRef: str(data.subscription_code),
              periodEnd: iso(data.next_payment_date),
            },
          ];
        case "subscription.disable":
          return [
            {
              ...base(str(data.subscription_code) ?? "?"),
              kind: "ended",
              subscriptionRef: str(data.subscription_code),
            },
          ];
        case "refund.processed":
          return [
            {
              ...base(str(data.id) ?? "?"),
              kind: "refunded",
              reference: str(obj(data.transaction).reference) ?? str(data.transaction_reference),
              amount: money,
            },
          ];
        default:
          return [base(str(data.id) ?? str(data.reference) ?? "?")];
      }
    },
    async syncPlan(args) {
      if (!args.interval) return `oneoff:${args.key}`; // one-offs are plain transactions on Paystack
      const data = await call("POST", "/plan", {
        name: `${args.product} ${args.name} (${args.currency})`,
        amount: args.amountMinor,
        interval: interval(args.interval),
        currency: args.currency,
      });
      const code = str(data.plan_code);
      if (!code) throw new Error("paystack returned no plan_code");
      return code;
    },
  };
}
