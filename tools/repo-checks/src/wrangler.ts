import { readFileSync } from "node:fs";
import type { ProductConfig } from "@kit/core";
import { type ParseError, parse, printParseErrorCode } from "jsonc-parser";

export interface WranglerRoute {
  pattern: string;
  custom_domain?: boolean;
  zone_name?: string;
}

export interface WranglerService {
  binding: string;
  service: string;
  entrypoint?: string;
  props?: Record<string, unknown>;
}

export interface WranglerEnvConfig {
  name?: string;
  routes?: Array<string | WranglerRoute>;
  workers_dev?: boolean;
  services?: WranglerService[];
  d1_databases?: { binding: string; database_name?: string }[];
  r2_buckets?: { binding: string }[];
  workflows?: { binding: string; class_name?: string }[];
}

export interface WranglerConfig extends WranglerEnvConfig {
  main?: string;
  compatibility_date?: string;
  assets?: {
    binding?: string;
    not_found_handling?: string;
    run_worker_first?: boolean | string[];
  };
  env?: Record<string, WranglerEnvConfig>;
}

export function readWranglerConfig(file: string): WranglerConfig {
  const errors: ParseError[] = [];
  const value = parse(readFileSync(file, "utf8"), errors, { allowTrailingComma: true });
  if (errors.length > 0) {
    const detail = errors.map((e) => `${printParseErrorCode(e.error)} at offset ${e.offset}`);
    throw new Error(`${file}: invalid JSONC (${detail.join(", ")})`);
  }
  return value as WranglerConfig;
}

function hasCustomDomain(env: WranglerEnvConfig | undefined, hostname: string): boolean {
  return (env?.routes ?? []).some(
    (route) =>
      typeof route === "object" && route.pattern === hostname && route.custom_domain === true,
  );
}

/**
 * Compares a product's wrangler config with its product.config.ts.
 * Returns one message per disagreement; an empty list means they agree.
 */
export function wranglerDisagreements(config: ProductConfig, wrangler: WranglerConfig): string[] {
  const problems: string[] = [];

  if (wrangler.name !== config.slug) {
    problems.push(`name is "${wrangler.name}" but product.config.ts slug is "${config.slug}"`);
  }
  if (!wrangler.compatibility_date) {
    problems.push("compatibility_date is missing");
  }
  if (wrangler.assets?.binding !== "ASSETS") {
    problems.push('assets.binding must be "ASSETS"');
  }
  if (wrangler.assets?.not_found_handling !== "single-page-application") {
    problems.push('assets.not_found_handling must be "single-page-application"');
  }
  const runFirst = wrangler.assets?.run_worker_first;
  if (!Array.isArray(runFirst) || !runFirst.includes("/api/*")) {
    problems.push('assets.run_worker_first must include "/api/*"');
  }

  for (const envName of ["staging", "production"] as const) {
    const domain = config.domains[envName];
    const envConfig = wrangler.env?.[envName];
    if (domain && !hasCustomDomain(envConfig, domain)) {
      problems.push(
        `env.${envName}.routes needs { "pattern": "${domain}", "custom_domain": true } to match product.config.ts`,
      );
    }
    if (!domain && envConfig?.routes?.length) {
      problems.push(`env.${envName} has routes but product.config.ts has no ${envName} domain`);
    }
  }
  if (config.domains.production && wrangler.env?.production?.workers_dev !== false) {
    problems.push("env.production.workers_dev must be false");
  }

  // Billing: the hub learns the calling product from the binding's props, so they must name
  // this product and nothing else (docs/BUILD_SPEC.md, section 13.2).
  const bindings = [wrangler, ...Object.values(wrangler.env ?? {})]
    .flatMap((e) => e.services ?? [])
    .filter((s) => s.binding === "BILLING");
  if (config.billing && bindings.length === 0)
    problems.push(
      'product.config.ts has billing but wrangler has no "BILLING" service binding to billing-hub',
    );
  // Bindings are not inherited: every named environment needs its own, and its BILLING
  // binding must point at the hub of the same environment.
  const required = [
    ["d1_databases", "DB"],
    ["r2_buckets", "FILES"],
    ["workflows", "RUN_WORKFLOW"],
  ] as const;
  for (const [envName, e] of Object.entries(wrangler.env ?? {})) {
    for (const [key, binding] of required)
      if (!(e[key] ?? []).some((b) => b.binding === binding))
        problems.push(`env.${envName} needs its own ${binding} binding (${key})`);
    const billing = (e.services ?? []).find((s) => s.binding === "BILLING");
    if (config.billing && !billing)
      problems.push(`env.${envName} needs its own BILLING service binding`);
    if (billing && billing.service !== `billing-hub-${envName}`)
      problems.push(
        `env.${envName}'s BILLING binding must target "billing-hub-${envName}", not "${billing.service}"`,
      );
  }
  for (const b of bindings) {
    if (b.entrypoint !== "BillingApi")
      problems.push('the BILLING binding must use entrypoint "BillingApi"');
    if (b.props?.product !== config.slug)
      problems.push(
        `the BILLING binding's props.product is "${String(b.props?.product)}" but the slug is "${config.slug}"`,
      );
  }

  return problems;
}
