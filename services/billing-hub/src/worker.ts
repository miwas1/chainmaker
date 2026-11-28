import { WorkerEntrypoint } from "cloudflare:workers";
import type { CheckoutRequest, HubClient } from "@kit/billing";
import { createHubApp } from "./app";
import type { HubEnv } from "./env";
import { createHub } from "./hub";
import { registry } from "./registry.generated";

const app = createHubApp({ registry });

/**
 * The internal API products call over a service binding. The calling product comes from the
 * binding's `props` (set in the product's wrangler config, which only someone who can deploy
 * this hub's callers can change), never from the arguments, so one product cannot act for
 * another. Named entrypoints are not routed from the internet.
 */
export class BillingApi extends WorkerEntrypoint<HubEnv> implements HubClient {
  private product(): string {
    const product = (this.ctx as unknown as { props?: { product?: unknown } }).props?.product;
    if (typeof product !== "string" || !registry[product])
      throw new Error("caller has no product identity");
    return product;
  }
  private hub() {
    return createHub(this.env, { registry });
  }
  createCheckout(request: CheckoutRequest) {
    return this.hub().createCheckout(this.product(), request);
  }
  confirmCheckout(reference: string) {
    return this.hub().confirmCheckout(this.product(), reference);
  }
  getManageLink(orgId: string) {
    return this.hub().getManageLink(this.product(), orgId);
  }
  getState(orgId: string) {
    return this.hub().getState(this.product(), orgId);
  }
}

export default {
  fetch: app.fetch,
  /** Every few minutes: retry deliveries that are due. */
  async scheduled(_controller: ScheduledController, env: HubEnv, ctx: ExecutionContext) {
    ctx.waitUntil(createHub(env, { registry }).retryDue());
  },
} satisfies ExportedHandler<HubEnv>;
