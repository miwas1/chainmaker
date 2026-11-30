import { WorkerEntrypoint } from "cloudflare:workers";
import type { CheckoutRequest, HubClient } from "@kit/billing";
import { createHubApp } from "./app";
import type { HubEnv } from "./env";
import { createHub } from "./hub";

const app = createHubApp({});

/**
 * The internal API products call over a service binding. The calling product comes from the
 * binding's `props` (set in the product's wrangler config, which only someone who can deploy
 * this hub's callers can change), never from the arguments, so one product cannot act for
 * another. Named entrypoints are not routed from the internet.
 */
export class BillingApi extends WorkerEntrypoint<HubEnv> implements HubClient {
  /** The calling product, from the binding's props, if it is registered with this hub. */
  private async caller() {
    const product = (this.ctx as unknown as { props?: { product?: unknown } }).props?.product;
    const hub = createHub(this.env, {});
    if (typeof product !== "string" || !(await hub.registry())[product])
      throw new Error("caller has no registered product identity");
    return { hub, product };
  }
  async createCheckout(request: CheckoutRequest) {
    const { hub, product } = await this.caller();
    return hub.createCheckout(product, request);
  }
  async confirmCheckout(reference: string) {
    const { hub, product } = await this.caller();
    return hub.confirmCheckout(product, reference);
  }
  async getManageLink(orgId: string) {
    const { hub, product } = await this.caller();
    return hub.getManageLink(product, orgId);
  }
  async getState(orgId: string) {
    const { hub, product } = await this.caller();
    return hub.getState(product, orgId);
  }
}

export default {
  fetch: app.fetch,
  /** Every few minutes: retry deliveries that are due. */
  async scheduled(_controller: ScheduledController, env: HubEnv, ctx: ExecutionContext) {
    ctx.waitUntil(createHub(env, {}).retryDue());
  },
} satisfies ExportedHandler<HubEnv>;
