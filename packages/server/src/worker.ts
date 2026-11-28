import type { AnyPack, ProductConfig } from "@kit/core";
import { type ApiOptions, createApi, type ResolveIdentity } from "./api";
import type { KitEnv } from "./env";
import type { LlmOptions } from "./llm";
import { createRunWorkflow } from "./workflow";

export interface ProductWorkerOptions extends LlmOptions {
  config: ProductConfig;
  resolveIdentity?: ResolveIdentity;
  mailer?: ApiOptions["mailer"];
  maxUploadBytes?: ApiOptions["maxUploadBytes"];
}

/**
 * Returns a product Worker: `fetch` (the Hono API plus static assets) and the pipeline
 * Workflow class. The product's worker.ts exports both:
 *
 *   const product = createProductWorker(pack, { config });
 *   export default { fetch: product.fetch };
 *   export const RunWorkflow = product.Workflow;
 *
 * @provisional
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
  return { fetch, Workflow, api };
}
