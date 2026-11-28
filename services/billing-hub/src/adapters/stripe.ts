import { safeEqual } from "@kit/billing";
import { emptyEvent, hmacHex, type ProviderAdapter, type ProviderEvent } from "./types";

/**
 * Stripe over fetch with form-encoded requests (docs.stripe.com, read 2026-11-28; API version
 * 2026-11-18.endive). Webhooks are verified by hand as Stripe documents: HMAC-SHA256 of
 * "t.rawBody" with the endpoint secret, compared with every v1 entry, within five minutes.
 * The period end lives on subscription items (items.data[].current_period_end).
 */
const API = "https://api.stripe.com/v1";
export const STRIPE_API_VERSION = "2026-11-18.endive";
const TOLERANCE_SECONDS = 300;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const unix = (v: unknown): string | null =>
  typeof v === "number" ? new Date(v * 1000).toISOString() : null;

/** Flattens { a: { b: 1 } } into Stripe's a[b]=1 form encoding. */
export function formEncode(value: Json, prefix = ""): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(value)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v === undefined || v === null) continue;
    if (Array.isArray(v))
      for (const [i, item] of v.entries()) out.push(...formEncode({ [i]: item } as Json, key));
    else if (typeof v === "object") out.push(...formEncode(v as Json, key));
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out;
}

export function stripeAdapter(
  secretKey: string,
  webhookSecret: string,
  fetcher: typeof fetch = fetch,
  nowSeconds = () => Math.floor(Date.now() / 1000),
): ProviderAdapter {
  async function call(method: "GET" | "POST", path: string, body?: Json): Promise<Json> {
    const res = await fetcher(`${API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${secretKey}`,
        "stripe-version": STRIPE_API_VERSION,
        ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}),
      },
      body: body ? formEncode(body).join("&") : undefined,
    });
    const json = obj(await res.json().catch(() => ({})));
    if (!res.ok) throw new Error(`stripe ${method} ${path.split("?")[0]} failed (${res.status})`);
    return json;
  }

  const periodEndOf = (subscription: Json) => {
    const items = obj(subscription.items).data;
    const first = Array.isArray(items) ? obj(items[0]) : {};
    return unix(first.current_period_end) ?? unix(subscription.current_period_end);
  };

  const mapStatus = (s: Json) => {
    const status = str(s.status);
    if (status === "active" || status === "trialing")
      return s.cancel_at_period_end === true || s.cancel_at ? "will_not_renew" : "active";
    if (status === "past_due" || status === "unpaid" || status === "incomplete") return "past_due";
    return "ended";
  };

  const invoiceSubscription = (invoice: Json) =>
    str(obj(obj(invoice.parent).subscription_details).subscription) ?? str(invoice.subscription);

  return {
    id: "stripe",
    async createCheckout(args) {
      if (!args.providerPlanId)
        throw new Error("no Stripe price for this plan; run billing:sync first");
      const session = await call("POST", "/checkout/sessions", {
        mode: args.mode,
        line_items: [{ price: args.providerPlanId, quantity: 1 }],
        success_url: args.returnUrl,
        cancel_url: `${args.returnUrl}${args.returnUrl.includes("?") ? "&" : "?"}cancelled=1`,
        client_reference_id: args.reference,
        customer_email: args.email,
        metadata: { ...args.metadata, reference: args.reference },
        ...(args.mode === "subscription"
          ? { subscription_data: { metadata: { ...args.metadata, reference: args.reference } } }
          : {}),
      });
      const url = str(session.url);
      if (!url) throw new Error("stripe returned no checkout url");
      return { url, providerRef: str(session.id) };
    },
    async confirmCheckout(args) {
      if (!args.providerRef)
        return {
          status: "pending",
          subscriptionRef: null,
          customerRef: null,
          periodEnd: null,
          amount: null,
        };
      const session = await call(
        "GET",
        `/checkout/sessions/${encodeURIComponent(args.providerRef)}`,
      );
      const paid = str(session.payment_status) === "paid" || str(session.status) === "complete";
      if (!paid)
        return {
          status: str(session.status) === "expired" ? "failed" : "pending",
          subscriptionRef: null,
          customerRef: null,
          periodEnd: null,
          amount: null,
        };
      const subscriptionRef = str(session.subscription);
      const periodEnd = subscriptionRef
        ? periodEndOf(await call("GET", `/subscriptions/${encodeURIComponent(subscriptionRef)}`))
        : null;
      return {
        status: "paid",
        subscriptionRef,
        customerRef: str(session.customer),
        periodEnd,
        amount:
          typeof session.amount_total === "number"
            ? {
                amountMinor: session.amount_total,
                currency: (str(session.currency) ?? "usd").toUpperCase(),
              }
            : null,
      };
    },
    async manageLink(args) {
      if (!args.customerRef) return null;
      const session = await call("POST", "/billing_portal/sessions", {
        customer: args.customerRef,
        return_url: args.returnUrl,
      });
      return str(session.url);
    },
    async getState(args) {
      const s = await call("GET", `/subscriptions/${encodeURIComponent(args.subscriptionRef)}`);
      return { status: mapStatus(s), periodEnd: periodEndOf(s) };
    },
    async verifyWebhook(headers, rawBody) {
      const header = headers.get("stripe-signature");
      if (!header || !webhookSecret) return false;
      const entries = header.split(",").map((p) => p.trim().split("=", 2) as [string, string]);
      const t = Number(entries.find(([k]) => k === "t")?.[1]);
      const signatures = entries.filter(([k]) => k === "v1").map(([, v]) => v);
      if (!Number.isInteger(t) || signatures.length === 0) return false;
      if (Math.abs(nowSeconds() - t) > TOLERANCE_SECONDS) return false;
      const expected = await hmacHex("SHA-256", webhookSecret, `${t}.${rawBody}`);
      return signatures.some((s) => safeEqual(expected, s));
    },
    parseWebhook(rawBody) {
      const event = obj(JSON.parse(rawBody));
      const id = str(event.id) ?? "?";
      const type = str(event.type) ?? "unknown";
      const o = obj(obj(event.data).object);
      const at = unix(event.created) ?? new Date().toISOString();
      const base: ProviderEvent = emptyEvent(id, at);
      switch (type) {
        case "checkout.session.completed":
          return [
            {
              ...base,
              kind: "checkout_paid",
              reference: str(o.client_reference_id) ?? str(obj(o.metadata).reference),
              subscriptionRef: str(o.subscription),
              customerRef: str(o.customer),
              amount:
                typeof o.amount_total === "number"
                  ? {
                      amountMinor: o.amount_total,
                      currency: (str(o.currency) ?? "usd").toUpperCase(),
                    }
                  : null,
            },
          ];
        case "invoice.paid": {
          // The first invoice is covered by checkout.session.completed.
          if (str(o.billing_reason) === "subscription_create") return [base];
          const line = obj(
            Array.isArray(obj(o.lines).data) ? (obj(o.lines).data as unknown[])[0] : {},
          );
          return [
            {
              ...base,
              kind: "renewed",
              subscriptionRef: invoiceSubscription(o),
              customerRef: str(o.customer),
              periodEnd: unix(obj(line.period).end),
              amount:
                typeof o.amount_paid === "number"
                  ? {
                      amountMinor: o.amount_paid,
                      currency: (str(o.currency) ?? "usd").toUpperCase(),
                    }
                  : null,
              reference: str(o.id),
            },
          ];
        }
        case "invoice.payment_failed":
          return [
            {
              ...base,
              kind: "payment_failed",
              subscriptionRef: invoiceSubscription(o),
              customerRef: str(o.customer),
            },
          ];
        case "customer.subscription.updated":
          return [
            o.cancel_at_period_end === true || o.cancel_at
              ? {
                  ...base,
                  kind: "will_not_renew",
                  subscriptionRef: str(o.id),
                  customerRef: str(o.customer),
                  periodEnd: periodEndOf(o),
                }
              : base,
          ];
        case "customer.subscription.deleted":
          return [
            { ...base, kind: "ended", subscriptionRef: str(o.id), customerRef: str(o.customer) },
          ];
        case "charge.refunded":
          return [
            {
              ...base,
              kind: "refunded",
              customerRef: str(o.customer),
              reference: str(o.payment_intent) ?? str(o.id),
              amount:
                typeof o.amount_refunded === "number"
                  ? {
                      amountMinor: o.amount_refunded,
                      currency: (str(o.currency) ?? "usd").toUpperCase(),
                    }
                  : null,
            },
          ];
        default:
          return [base];
      }
    },
    async syncPlan(args) {
      const product = await call("POST", "/products", {
        name: `${args.product} ${args.name}`,
        metadata: { product: args.product, key: args.key },
      });
      const price = await call("POST", "/prices", {
        product: str(product.id),
        unit_amount: args.amountMinor,
        currency: args.currency.toLowerCase(),
        ...(args.interval
          ? { recurring: { interval: args.interval === "yearly" ? "year" : "month" } }
          : {}),
        metadata: { product: args.product, key: args.key },
      });
      const id = str(price.id);
      if (!id) throw new Error("stripe returned no price id");
      return id;
    },
  };
}
