import type { ProductConfig } from "@kit/core";
import { Hono } from "hono";
import type { KitEnv } from "./env";

export interface ProductWorkerOptions {
  config: ProductConfig;
}

export type ProductApp<E extends KitEnv = KitEnv> = Hono<{ Bindings: E }>;

/** Builds the `/api` routes. Exported so tests and the typed RPC client can use the app. */
export function createApiApp<E extends KitEnv = KitEnv>(options: ProductWorkerOptions) {
  const { config } = options;
  const api = new Hono<{ Bindings: E }>()
    .get("/health", (c) => c.json({ ok: true as const, product: config.slug }))
    .all("*", (c) => c.json({ error: "not_found" }, 404));
  return new Hono<{ Bindings: E }>().route("/api", api);
}

/**
 * Returns the default export of a product Worker.
 *
 * Requests under `/api/*` reach the Worker first (wrangler `assets.run_worker_first`).
 * Anything else that reaches the Worker is handed to the static assets binding, which applies
 * the single-page-application fallback.
 *
 * @provisional The signature becomes `createProductWorker(pack, options)` in Phase 2.
 */
export function createProductWorker<E extends KitEnv = KitEnv>(options: ProductWorkerOptions) {
  const app = createApiApp<E>(options);
  return {
    async fetch(request, env, ctx) {
      const { pathname } = new URL(request.url);
      if (pathname === "/api" || pathname.startsWith("/api/")) {
        return app.fetch(request, env, ctx);
      }
      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }
      return new Response("Not found", { status: 404 });
    },
  } satisfies ExportedHandler<E>;
}
