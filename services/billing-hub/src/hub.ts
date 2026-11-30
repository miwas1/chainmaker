import {
  type BillingEvent,
  type BillingEventType,
  type CheckoutRequest,
  type ConfirmResult,
  SIGNATURE_HEADER,
  type SubscriptionState,
  signEvent,
} from "@kit/billing";
import { and, desc, eq, inArray, lte, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { fakeAdapter } from "./adapters/fake";
import { paystackAdapter } from "./adapters/paystack";
import { stripeAdapter } from "./adapters/stripe";
import {
  addInterval,
  type ProviderAdapter,
  type ProviderEvent,
  type ProviderId,
} from "./adapters/types";
import * as t from "./db/schema";
import { eventSecretName, type HubEnv } from "./env";
import {
  findOffer,
  loadRegistry,
  type ProductEntry,
  type ProductRegistry,
  RegistrationSchema,
} from "./registry";

const RETRY_MINUTES = [1, 5, 30, 120, 720];
export const MAX_ATTEMPTS = RETRY_MINUTES.length + 1;

const log = (event: string, fields: Record<string, unknown>) =>
  console.log(
    JSON.stringify({
      level: "info",
      event,
      service: "billing-hub",
      ...fields,
      at: new Date().toISOString(),
    }),
  );

export interface HubDeps {
  /** Replaces the registered products (tests). By default they come from the hub's database. */
  registry?: ProductRegistry;
  /** Outbound delivery to products (tests capture it). */
  fetcher?: typeof fetch;
  now?: () => Date;
  /** Replaces provider adapters (tests). */
  adapters?: Partial<Record<ProviderId, ProviderAdapter>>;
}

/** Hub logic over its own database. Every product-facing call is scoped to the calling product. */
export function createHub(env: HubEnv, deps: HubDeps) {
  const db = drizzle(env.HUB_DB, { schema: t });
  let loaded: ProductRegistry | null = deps.registry ?? null;
  /** The registered products, read once per hub instance. */
  const registry = async (): Promise<ProductRegistry> => {
    loaded ??= await loadRegistry(env.HUB_DB);
    return loaded;
  };
  const now = deps.now ?? (() => new Date());
  const fetcher = deps.fetcher ?? fetch;
  const envName = env.HUB_ENV ?? "local";
  const fake = env.FAKE_PROVIDER === "true";
  const hubUrl = env.HUB_URL ?? "http://localhost:8787";

  const fakeStore = {
    async checkout(reference: string) {
      const [c] = await db
        .select()
        .from(t.checkouts)
        .where(eq(t.checkouts.reference, reference))
        .limit(1);
      if (!c) return null;
      const sub = c.subscriptionRef
        ? (
            await db
              .select()
              .from(t.subscriptions)
              .where(eq(t.subscriptions.subscriptionRef, c.subscriptionRef))
              .limit(1)
          )[0]
        : undefined;
      return {
        status: c.status,
        subscriptionRef: c.subscriptionRef,
        customerRef: c.customerRef,
        periodEnd: sub?.periodEnd ?? null,
        amount: { amountMinor: c.amountMinor, currency: c.currency },
      };
    },
    async subscription(ref: string) {
      const [s] = await db
        .select()
        .from(t.subscriptions)
        .where(eq(t.subscriptions.subscriptionRef, ref))
        .limit(1);
      return s
        ? {
            status: s.status as "active" | "past_due" | "will_not_renew" | "ended",
            periodEnd: s.periodEnd,
          }
        : null;
    },
  };

  function adapter(provider: string): ProviderAdapter {
    const override = deps.adapters?.[provider as ProviderId];
    if (override) return override;
    if (fake || provider === "fake") return fakeAdapter(hubUrl, fakeStore);
    if (provider === "paystack") {
      if (!env.PAYSTACK_SECRET_KEY) throw new Error("Paystack is not configured");
      return paystackAdapter(env.PAYSTACK_SECRET_KEY);
    }
    if (provider === "stripe") {
      if (!env.STRIPE_SECRET_KEY) throw new Error("Stripe is not configured");
      return stripeAdapter(env.STRIPE_SECRET_KEY, env.STRIPE_WEBHOOK_SECRET ?? "");
    }
    throw new Error(`unknown provider ${provider}`);
  }
  /** The provider that takes the money for a price: the fake one stands in locally. */
  const providerFor = (priceProvider: string) => (fake ? "fake" : priceProvider);

  async function productUrl(product: string): Promise<string | null> {
    try {
      const overrides = JSON.parse(env.PRODUCT_URLS ?? "{}") as Record<string, string>;
      if (overrides[product]) return overrides[product].replace(/\/+$/, "");
    } catch {}
    const domain = (await registry())[product]?.domains[envName as "staging" | "production"];
    return domain ? `https://${domain}` : null;
  }

  async function providerPlanId(product: string, key: string, currency: string, provider: string) {
    if (provider === "fake") return `fake_${product}_${key}_${currency.toLowerCase()}`;
    const [row] = await db
      .select()
      .from(t.providerPlans)
      .where(
        and(
          eq(t.providerPlans.env, envName),
          eq(t.providerPlans.product, product),
          eq(t.providerPlans.planKey, key),
          eq(t.providerPlans.currency, currency),
        ),
      )
      .limit(1);
    return row?.providerPlanId ?? null;
  }

  // ---------- internal API ----------

  async function createCheckout(product: string, req: CheckoutRequest) {
    const entry = (await registry())[product];
    const offer = findOffer(entry, req);
    if (!entry || !offer) throw new Error("unknown product, plan or currency");
    const provider = providerFor(offer.price.provider);
    const key = offer.kind === "plan" ? offer.plan.key : offer.oneOff.key;
    const interval = offer.kind === "plan" ? offer.plan.interval : null;
    const reference = `kit_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
    const returnUrl = `${req.returnUrl}${req.returnUrl.includes("?") ? "&" : "?"}reference=${reference}`;
    await db.insert(t.checkouts).values({
      reference,
      product,
      orgId: req.orgId,
      planKey: offer.kind === "plan" ? key : null,
      oneOffKey: offer.kind === "one_off" ? key : null,
      currency: offer.price.currency,
      amountMinor: offer.price.amountMinor,
      provider,
      env: envName,
      customerEmail: req.customerEmail,
      returnUrl,
      status: "open",
      createdAt: now().toISOString(),
    });
    const out = await adapter(provider).createCheckout({
      reference,
      mode: offer.kind === "plan" ? "subscription" : "payment",
      email: req.customerEmail,
      amountMinor: offer.price.amountMinor,
      currency: offer.price.currency,
      interval,
      providerPlanId: await providerPlanId(product, key, offer.price.currency, provider),
      returnUrl,
      metadata: {
        product,
        orgId: req.orgId,
        env: envName,
        ...(offer.kind === "plan" ? { planKey: key } : { oneOffKey: key }),
      },
    });
    if (out.providerRef)
      await db
        .update(t.checkouts)
        .set({ providerRef: out.providerRef })
        .where(eq(t.checkouts.reference, reference));
    log("checkout.created", { product, orgId: req.orgId, reference, provider });
    return { url: out.url, reference };
  }

  async function checkoutFor(product: string, reference: string) {
    const [c] = await db
      .select()
      .from(t.checkouts)
      .where(and(eq(t.checkouts.reference, reference), eq(t.checkouts.product, product)))
      .limit(1);
    return c ?? null;
  }

  function checkoutEvent(
    c: typeof t.checkouts.$inferSelect,
    id: string,
    occurredAt: string,
    extra: Partial<BillingEvent>,
  ): BillingEvent {
    return {
      id,
      type: c.planKey ? "checkout.completed" : "payment.succeeded",
      product: c.product,
      orgId: c.orgId,
      occurredAt,
      provider: c.provider as BillingEvent["provider"],
      planKey: c.planKey,
      oneOffKey: c.oneOffKey,
      periodEnd: null,
      reference: c.reference,
      subscriptionRef: c.subscriptionRef,
      amount: { amountMinor: c.amountMinor, currency: c.currency },
      ...extra,
    };
  }

  async function linkSubscription(
    c: typeof t.checkouts.$inferSelect,
    subscriptionRef: string,
    customerRef: string | null,
    periodEnd: string | null,
    status = "active",
  ) {
    const ts = now().toISOString();
    await db
      .insert(t.subscriptions)
      .values({
        provider: c.provider,
        subscriptionRef,
        customerRef,
        product: c.product,
        orgId: c.orgId,
        planKey: c.planKey ?? "",
        status,
        periodEnd,
        createdAt: ts,
        updatedAt: ts,
      })
      .onConflictDoUpdate({
        target: [t.subscriptions.provider, t.subscriptions.subscriptionRef],
        set: { customerRef, periodEnd, updatedAt: ts },
      });
    await db
      .update(t.checkouts)
      .set({ subscriptionRef })
      .where(eq(t.checkouts.reference, c.reference));
  }

  /** Asks the provider whether the payment went through (the customer has just come back). */
  async function confirmCheckout(product: string, reference: string): Promise<ConfirmResult> {
    const c = await checkoutFor(product, reference);
    if (!c) return { status: "unknown", event: null };
    const interval = c.planKey
      ? ((await registry())[product]?.billing?.plans.find((p) => p.key === c.planKey)?.interval ??
        "monthly")
      : null;
    const outcome = await adapter(c.provider).confirmCheckout({
      reference,
      providerRef: c.providerRef,
      interval,
      providerPlanId: c.planKey
        ? await providerPlanId(product, c.planKey, c.currency, c.provider)
        : null,
    });
    if (outcome.status !== "paid") return { status: outcome.status, event: null };
    await db
      .update(t.checkouts)
      .set({ status: "paid", customerRef: outcome.customerRef ?? c.customerRef })
      .where(eq(t.checkouts.reference, reference));
    if (outcome.subscriptionRef)
      await linkSubscription(c, outcome.subscriptionRef, outcome.customerRef, outcome.periodEnd);
    const fresh = (await checkoutFor(product, reference)) ?? c;
    return {
      status: "paid",
      event: checkoutEvent(fresh, `confirm:${reference}`, now().toISOString(), {
        periodEnd: outcome.periodEnd ?? (c.planKey ? addInterval(now(), interval) : null),
        subscriptionRef: outcome.subscriptionRef ?? fresh.subscriptionRef,
        amount: outcome.amount ?? { amountMinor: c.amountMinor, currency: c.currency },
      }),
    };
  }

  async function latestSubscription(product: string, orgId: string) {
    const [s] = await db
      .select()
      .from(t.subscriptions)
      .where(and(eq(t.subscriptions.product, product), eq(t.subscriptions.orgId, orgId)))
      .orderBy(desc(t.subscriptions.createdAt))
      .limit(1);
    return s ?? null;
  }

  async function getManageLink(product: string, orgId: string) {
    const s = await latestSubscription(product, orgId);
    if (!s) return { url: null };
    const base = await productUrl(product);
    return {
      url: await adapter(s.provider).manageLink({
        subscriptionRef: s.subscriptionRef,
        customerRef: s.customerRef,
        returnUrl: `${base ?? ""}/billing`,
      }),
    };
  }

  async function getState(product: string, orgId: string): Promise<SubscriptionState> {
    const s = await latestSubscription(product, orgId);
    if (!s) return { status: "none", planKey: null, periodEnd: null, subscriptionRef: null };
    const state = await adapter(s.provider).getState({ subscriptionRef: s.subscriptionRef });
    if (state)
      await db
        .update(t.subscriptions)
        .set({
          status: state.status,
          periodEnd: state.periodEnd ?? s.periodEnd,
          updatedAt: now().toISOString(),
        })
        .where(
          and(
            eq(t.subscriptions.provider, s.provider),
            eq(t.subscriptions.subscriptionRef, s.subscriptionRef),
          ),
        );
    return {
      status: state?.status ?? (s.status as SubscriptionState["status"]),
      planKey: s.planKey,
      periodEnd: state?.periodEnd ?? s.periodEnd,
      subscriptionRef: s.subscriptionRef,
    };
  }

  // ---------- events ----------

  const KIND_TO_TYPE: Partial<Record<ProviderEvent["kind"], BillingEventType>> = {
    renewed: "subscription.renewed",
    payment_failed: "subscription.payment_failed",
    will_not_renew: "subscription.will_not_renew",
    ended: "subscription.ended",
  };

  /** Works out product and org for a provider event and translates it; null when it cannot. */
  async function translate(
    provider: string,
    pe: ProviderEvent,
    id: string,
  ): Promise<BillingEvent | null> {
    const findCheckout = async () =>
      pe.reference
        ? ((
            await db
              .select()
              .from(t.checkouts)
              .where(
                and(eq(t.checkouts.reference, pe.reference), eq(t.checkouts.provider, provider)),
              )
              .limit(1)
          )[0] ?? null)
        : null;
    const findSubscription = async () => {
      const conds = [
        ...(pe.subscriptionRef ? [eq(t.subscriptions.subscriptionRef, pe.subscriptionRef)] : []),
        ...(pe.customerRef && !pe.subscriptionRef
          ? [eq(t.subscriptions.customerRef, pe.customerRef)]
          : []),
      ];
      if (conds.length === 0) return null;
      const [s] = await db
        .select()
        .from(t.subscriptions)
        .where(and(eq(t.subscriptions.provider, provider), or(...conds)))
        .orderBy(desc(t.subscriptions.createdAt))
        .limit(1);
      return s ?? null;
    };
    if (pe.kind === "checkout_paid") {
      const c = await findCheckout();
      if (!c) return null;
      await db
        .update(t.checkouts)
        .set({ status: "paid", customerRef: pe.customerRef ?? c.customerRef })
        .where(eq(t.checkouts.reference, c.reference));
      const interval = c.planKey
        ? ((await registry())[c.product]?.billing?.plans.find((p) => p.key === c.planKey)
            ?.interval ?? "monthly")
        : null;
      if (pe.subscriptionRef)
        await linkSubscription(c, pe.subscriptionRef, pe.customerRef, pe.periodEnd);
      const fresh = (await findCheckout()) ?? c;
      return checkoutEvent(fresh, id, pe.occurredAt, {
        periodEnd:
          pe.periodEnd ?? (c.planKey ? addInterval(new Date(pe.occurredAt), interval) : null),
        amount: pe.amount ?? { amountMinor: c.amountMinor, currency: c.currency },
      });
    }
    if (pe.kind === "subscription_created") {
      // Paystack: the subscription follows the first charge; link it through the customer.
      const [c] = pe.customerRef
        ? await db
            .select()
            .from(t.checkouts)
            .where(
              and(
                eq(t.checkouts.provider, provider),
                eq(t.checkouts.customerRef, pe.customerRef),
                eq(t.checkouts.status, "paid"),
              ),
            )
            .orderBy(desc(t.checkouts.createdAt))
            .limit(1)
        : [];
      if (!c?.planKey || !pe.subscriptionRef) return null;
      await linkSubscription(c, pe.subscriptionRef, pe.customerRef, pe.periodEnd);
      return {
        ...checkoutEvent({ ...c, subscriptionRef: pe.subscriptionRef }, id, pe.occurredAt, {
          periodEnd: pe.periodEnd,
          amount: null,
        }),
        type: "subscription.started",
      };
    }
    if (pe.kind === "refunded") {
      const c = await findCheckout();
      const s = c ? null : await findSubscription();
      const owner = c ?? s;
      if (!owner) return null;
      return {
        id,
        type: "payment.refunded",
        product: owner.product,
        orgId: owner.orgId,
        occurredAt: pe.occurredAt,
        provider: provider as BillingEvent["provider"],
        planKey: owner.planKey || null,
        oneOffKey: c?.oneOffKey ?? null,
        periodEnd: null,
        reference: pe.reference,
        subscriptionRef: s?.subscriptionRef ?? c?.subscriptionRef ?? null,
        amount: pe.amount,
      };
    }
    const type = KIND_TO_TYPE[pe.kind];
    if (!type) return null;
    const s = await findSubscription();
    if (!s) return null;
    const status =
      pe.kind === "renewed" ? "active" : pe.kind === "payment_failed" ? "past_due" : pe.kind;
    await db
      .update(t.subscriptions)
      .set({ status, periodEnd: pe.periodEnd ?? s.periodEnd, updatedAt: now().toISOString() })
      .where(
        and(
          eq(t.subscriptions.provider, s.provider),
          eq(t.subscriptions.subscriptionRef, s.subscriptionRef),
        ),
      );
    return {
      id,
      type,
      product: s.product,
      orgId: s.orgId,
      occurredAt: pe.occurredAt,
      provider: provider as BillingEvent["provider"],
      planKey: s.planKey,
      oneOffKey: null,
      periodEnd: pe.periodEnd,
      reference: pe.reference,
      subscriptionRef: s.subscriptionRef,
      amount: pe.amount,
    };
  }

  /** Records a provider event once, translates it and delivers it (or parks it). */
  async function ingest(
    provider: string,
    pe: ProviderEvent,
  ): Promise<"duplicate" | "ignored" | "parked" | "delivered" | "retrying"> {
    const id = `${provider}:${pe.id}`;
    const ts = now().toISOString();
    const inserted = await db
      .insert(t.events)
      .values({ id, provider, type: pe.kind, status: "pending", createdAt: ts })
      .onConflictDoNothing()
      .returning({ id: t.events.id });
    if (inserted.length === 0) return "duplicate";
    if (pe.kind === "ignored") {
      await db.update(t.events).set({ status: "ignored" }).where(eq(t.events.id, id));
      return "ignored";
    }
    const event = await translate(provider, pe, id);
    if (!event || !(await registry())[event.product]) {
      await db
        .update(t.events)
        .set({
          status: "parked",
          lastError: event ? "unknown product" : "no matching checkout or subscription",
          product: event?.product ?? null,
          orgId: event?.orgId ?? null,
        })
        .where(eq(t.events.id, id));
      log("event.parked", { id, kind: pe.kind });
      return "parked";
    }
    await db
      .update(t.events)
      .set({ product: event.product, orgId: event.orgId, type: event.type, payload: event })
      .where(eq(t.events.id, id));
    return deliver(id);
  }

  /** Signs and POSTs one event to its product; schedules a retry or marks it failed. */
  async function deliver(id: string): Promise<"delivered" | "retrying"> {
    const [row] = await db.select().from(t.events).where(eq(t.events.id, id)).limit(1);
    if (!row?.product || !row.payload) return "retrying";
    const attempts = row.attempts + 1;
    const url = await productUrl(row.product);
    const secret = env[eventSecretName(row.product)];
    let error: string | null = null;
    if (!url) error = "no product url";
    else if (!secret) error = "no event secret";
    else {
      const body = JSON.stringify(row.payload);
      try {
        const res = await fetcher(`${url}/api/billing/events`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            [SIGNATURE_HEADER]: await signEvent(secret, body, Math.floor(now().getTime() / 1000)),
          },
          body,
        });
        if (!res.ok) error = `product answered ${res.status}`;
      } catch (e) {
        error = e instanceof Error ? e.name : "fetch failed";
      }
    }
    if (!error) {
      await db
        .update(t.events)
        .set({
          status: "delivered",
          attempts,
          deliveredAt: now().toISOString(),
          lastError: null,
          nextAttemptAt: null,
        })
        .where(eq(t.events.id, id));
      log("event.delivered", { id, product: row.product, attempts });
      return "delivered";
    }
    const failed = attempts >= MAX_ATTEMPTS;
    const delay = RETRY_MINUTES[attempts - 1] ?? 0;
    await db
      .update(t.events)
      .set({
        status: failed ? "failed" : "retrying",
        attempts,
        lastError: error,
        nextAttemptAt: failed ? null : new Date(now().getTime() + delay * 60_000).toISOString(),
      })
      .where(eq(t.events.id, id));
    log("event.delivery_failed", { id, product: row.product, attempts, final: failed });
    return "retrying";
  }

  async function retryDue(): Promise<number> {
    const due = await db
      .select({ id: t.events.id })
      .from(t.events)
      .where(
        and(
          inArray(t.events.status, ["pending", "retrying"]),
          lte(t.events.nextAttemptAt, now().toISOString()),
        ),
      )
      .limit(100);
    for (const e of due) await deliver(e.id);
    return due.length;
  }

  async function handleWebhook(
    provider: "paystack" | "stripe",
    request: Request,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const raw = await request.text();
    let a: ProviderAdapter;
    try {
      a = adapter(provider);
    } catch {
      return { status: 503, body: { error: "provider not configured" } };
    }
    if (!(await a.verifyWebhook(request.headers, raw))) {
      log("webhook.rejected", { provider });
      return { status: 401, body: { error: "invalid signature" } };
    }
    const results = [];
    for (const pe of a.parseWebhook(raw)) results.push(await ingest(provider, pe));
    return { status: 200, body: { ok: true, results } };
  }

  // ---------- fake provider (local and tests) ----------

  async function fakePay(reference: string, outcome: "paid" | "failed") {
    const [c] = await db
      .select()
      .from(t.checkouts)
      .where(eq(t.checkouts.reference, reference))
      .limit(1);
    if (!c || c.provider !== "fake") return null;
    if (outcome === "failed") {
      await db
        .update(t.checkouts)
        .set({ status: "failed" })
        .where(eq(t.checkouts.reference, reference));
      return c.returnUrl;
    }
    const interval = c.planKey
      ? ((await registry())[c.product]?.billing?.plans.find((p) => p.key === c.planKey)?.interval ??
        "monthly")
      : null;
    const customerRef = `fake_cus_${c.orgId}`;
    const subscriptionRef = c.planKey ? `fake_sub_${reference}` : null;
    const periodEnd = c.planKey ? addInterval(now(), interval) : null;
    await db
      .update(t.checkouts)
      .set({ status: "paid", customerRef })
      .where(eq(t.checkouts.reference, reference));
    if (subscriptionRef) await linkSubscription(c, subscriptionRef, customerRef, periodEnd);
    await ingest("fake", {
      id: `paid:${reference}`,
      kind: "checkout_paid",
      reference,
      subscriptionRef,
      customerRef,
      providerPlanId: null,
      periodEnd,
      amount: { amountMinor: c.amountMinor, currency: c.currency },
      occurredAt: now().toISOString(),
    });
    return c.returnUrl;
  }

  async function fakeEmit(
    subscriptionRef: string,
    kind: "renewed" | "payment_failed" | "will_not_renew" | "ended",
    periodEnd?: string,
  ) {
    const [s] = await db
      .select()
      .from(t.subscriptions)
      .where(
        and(
          eq(t.subscriptions.provider, "fake"),
          eq(t.subscriptions.subscriptionRef, subscriptionRef),
        ),
      )
      .limit(1);
    if (!s) return null;
    const plan = (await registry())[s.product]?.billing?.plans.find((p) => p.key === s.planKey);
    const nextEnd =
      kind === "renewed"
        ? (periodEnd ??
          addInterval(new Date(s.periodEnd ?? now().toISOString()), plan?.interval ?? "monthly"))
        : (periodEnd ?? s.periodEnd);
    const price = plan?.prices[0];
    return ingest("fake", {
      id: `${kind}:${subscriptionRef}:${now().getTime()}:${crypto.randomUUID().slice(0, 8)}`,
      kind,
      reference: null,
      subscriptionRef,
      customerRef: s.customerRef,
      providerPlanId: null,
      periodEnd: nextEnd,
      amount:
        kind === "renewed" && price
          ? { amountMinor: price.amountMinor, currency: price.currency }
          : null,
      occurredAt: now().toISOString(),
    });
  }

  // ---------- admin ----------

  async function listEvents(statuses: string[]) {
    return db
      .select()
      .from(t.events)
      .where(inArray(t.events.status, statuses))
      .orderBy(desc(t.events.createdAt))
      .limit(200);
  }

  async function syncPlans(product: string, mode: "test" | "live") {
    const entry = (await registry())[product];
    if (!entry?.billing) throw new Error("unknown product or no billing");
    if (mode === "live" && envName !== "production")
      throw new Error("live mode runs only in the production hub");
    const out: { key: string; currency: string; provider: string; providerPlanId: string }[] = [];
    const offers = [
      ...entry.billing.plans.map((p) => ({
        key: p.key,
        name: p.name,
        interval: p.interval,
        prices: p.prices,
      })),
      ...entry.billing.oneOff.map((o) => ({
        key: o.key,
        name: o.name,
        interval: null,
        prices: o.prices,
      })),
    ];
    for (const offer of offers) {
      for (const price of offer.prices) {
        const provider = providerFor(price.provider);
        const providerPlanId = await adapter(provider).syncPlan({
          product,
          key: offer.key,
          name: offer.name,
          amountMinor: price.amountMinor,
          currency: price.currency,
          interval: offer.interval,
        });
        const values = {
          env: envName,
          product,
          planKey: offer.key,
          currency: price.currency,
          provider,
          providerPlanId,
          amountMinor: price.amountMinor,
          updatedAt: now().toISOString(),
        };
        await db
          .insert(t.providerPlans)
          .values(values)
          .onConflictDoUpdate({
            target: [
              t.providerPlans.env,
              t.providerPlans.product,
              t.providerPlans.planKey,
              t.providerPlans.currency,
            ],
            set: values,
          });
        out.push({ key: offer.key, currency: price.currency, provider, providerPlanId });
      }
    }
    return out;
  }

  // ---------- registered products ----------

  async function registerProduct(
    input: unknown,
  ): Promise<{ ok: true; entry: ProductEntry } | { ok: false; problems: string[] }> {
    const parsed = RegistrationSchema.safeParse(input);
    if (!parsed.success)
      return {
        ok: false,
        problems: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
      };
    const e = parsed.data;
    const values = {
      slug: e.slug,
      name: e.name,
      domains: e.domains,
      billing: e.billing,
      updatedAt: now().toISOString(),
    };
    await db
      .insert(t.products)
      .values(values)
      .onConflictDoUpdate({ target: t.products.slug, set: values });
    loaded = null;
    log("product.registered", { product: e.slug, plans: e.billing.plans.length });
    return { ok: true, entry: e };
  }

  async function removeProduct(slug: string) {
    await db.delete(t.products).where(eq(t.products.slug, slug));
    loaded = null;
    log("product.removed", { product: slug });
  }

  return {
    registry,
    registerProduct,
    removeProduct,
    createCheckout,
    confirmCheckout,
    getManageLink,
    getState,
    handleWebhook,
    ingest,
    deliver,
    retryDue,
    fakePay,
    fakeEmit,
    listEvents,
    syncPlans,
    productUrl,
    checkoutFor,
  };
}

export type Hub = ReturnType<typeof createHub>;
