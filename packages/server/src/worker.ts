import type { AnyPack, ProductConfig } from "@kit/core";
import { type ApiOptions, createApi, type ResolveIdentity } from "./api";
import { createEmailHandler, type EmailIntakeOptions, type InboundEmail } from "./email";
import type { KitEnv } from "./env";
import type { LlmOptions } from "./llm";
import { createRunWorkflow } from "./workflow";

export interface ProductWorkerOptions extends LlmOptions {
  config: ProductConfig;
  resolveIdentity?: ResolveIdentity;
  mailer?: ApiOptions["mailer"];
  maxUploadBytes?: ApiOptions["maxUploadBytes"];
  email?: EmailIntakeOptions;
}

/**
 * Returns a product Worker: `fetch` (the Hono API plus static assets), `email` (inbound mail
 * from Email Routing; rejects everything unless the pack declares `intake.email`) and the
 * pipeline Workflow class. The product's worker.ts exports them:
 *
 *   const product = createProductWorker(pack, { config });
 *   export default { fetch: product.fetch, email: product.email };
 *   export const RunWorkflow = product.Workflow;
 */
export function createProductWorker(pack: AnyPack, options: ProductWorkerOptions) {
  const api = createApi(pack, {
    config: options.config,
    resolveIdentity: options.resolveIdentity,
    mailer: options.mailer,
    maxUploadBytes: options.maxUploadBytes,
  });
  const Workflow = createRunWorkflow(pack, {
    recordings: options.recordings,
    driver: options.driver,
  });
  const fetch = async (request: Request, env: KitEnv, ctx: ExecutionContext): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (pathname === "/api" || pathname.startsWith("/api/")) return api.fetch(request, env, ctx);
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Not found", { status: 404 });
  };
  const handleEmail = createEmailHandler(pack, options.email);
  const email = (message: InboundEmail, env: KitEnv, _ctx?: ExecutionContext) =>
    handleEmail(message, env);
  return { fetch, email, Workflow, api };
}
