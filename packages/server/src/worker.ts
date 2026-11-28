import type { AnyPack, ProductConfig } from "@kit/core";
import type { Scorer } from "@kit/evals";
import { type ApiOptions, createApi, type ResolveIdentity } from "./api";
import { cloudflareMailer, consoleMailer } from "./auth/mailer";
import { type BillingOptions, createBilling } from "./billing";
import { createEmailHandler, type EmailIntakeOptions, type InboundEmail } from "./email";
import type { KitEnv } from "./env";
import type { LlmOptions } from "./llm";
import { createLogger } from "./logger";
import { createRunWorkflow } from "./workflow";

export interface ProductWorkerOptions extends LlmOptions {
  config: ProductConfig;
  resolveIdentity?: ResolveIdentity;
  mailer?: ApiOptions["mailer"];
  maxUploadBytes?: ApiOptions["maxUploadBytes"];
  email?: EmailIntakeOptions;
  billing?: BillingOptions;
  /** The product's replay scorer; enables in-app replay sets. */
  scorer?: Scorer;
}

/**
 * Returns a product Worker: `fetch` (the Hono API plus static assets), `email` (inbound mail
 * from Email Routing; rejects everything unless the pack declares `intake.email`) and the
 * pipeline Workflow class. The product's worker.ts exports them:
 *
 *   const product = createProductWorker(pack, { config });
 *   export default { fetch: product.fetch, email: product.email, scheduled: product.scheduled };
 *   export const RunWorkflow = product.Workflow;
 */
export function createProductWorker(pack: AnyPack, options: ProductWorkerOptions) {
  const mailerFor =
    options.mailer ??
    ((env: KitEnv) =>
      env.EMAIL && env.MAIL_FROM
        ? cloudflareMailer(env.EMAIL, env.MAIL_FROM, options.config.name)
        : consoleMailer());
  const billing = createBilling(options.config, {
    mailerFor,
    log: createLogger({ product: options.config.slug }),
    options: options.billing,
  });
  const api = createApi(pack, {
    config: options.config,
    resolveIdentity: options.resolveIdentity,
    mailer: mailerFor,
    maxUploadBytes: options.maxUploadBytes,
    billing,
    scorer: options.scorer,
  });
  const Workflow = createRunWorkflow(
    pack,
    { recordings: options.recordings, driver: options.driver },
    options.scorer,
  );
  const fetch = async (request: Request, env: KitEnv, ctx: ExecutionContext): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (pathname === "/api" || pathname.startsWith("/api/")) return api.fetch(request, env, ctx);
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Not found", { status: 404 });
  };
  const handleEmail = createEmailHandler(pack, {
    ...options.email,
    blockedReason: (env, data) => billing.blockedReason(env, data, "run"),
  });
  const email = (message: InboundEmail, env: KitEnv, _ctx?: ExecutionContext) =>
    handleEmail(message, env);
  /** Daily cron: billing transitions, trial notices and reconciliation with the hub. */
  const scheduled = (_controller: ScheduledController, env: KitEnv, ctx: ExecutionContext) =>
    ctx.waitUntil(billing.daily(env));
  return { fetch, email, scheduled, Workflow, api, billing };
}
