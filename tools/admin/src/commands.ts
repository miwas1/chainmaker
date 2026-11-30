/**
 * Operator commands (docs/BUILD_SPEC.md, sections 13.3 and 13.4). Each turns arguments into one
 * HTTP request to a product's /api/admin/* or the hub's /admin/* routes, which exist only while
 * their admin token secret is set. Tokens come from the environment and are never printed.
 */
export interface AdminRequest {
  url: string;
  init: RequestInit;
  describe: string;
}

export type Args = Record<string, string | boolean | undefined>;

const DEFAULT_LOCAL_PRODUCT = "http://localhost:5173";
const DEFAULT_LOCAL_HUB = "http://localhost:8787";

export class UsageError extends Error {}

function need(args: Args, name: string): string {
  const v = args[name];
  if (typeof v !== "string" || !v) throw new UsageError(`--${name} is required`);
  return v;
}

function bearer(token: string | undefined, name: string): Record<string, string> {
  if (!token)
    throw new UsageError(`set ${name} in the environment (the same value as the deployed secret)`);
  return { authorization: `Bearer ${token}`, "content-type": "application/json" };
}

/** Base URL of a product: --url, else its domain for --env, else localhost. */
export function productBase(
  args: Args,
  domains: { staging?: string; production?: string } = {},
): string {
  if (typeof args.url === "string") return args.url.replace(/\/+$/, "");
  const env = (args.env as string | undefined) ?? "local";
  if (env === "local") return DEFAULT_LOCAL_PRODUCT;
  const domain = domains[env as "staging" | "production"];
  if (!domain)
    throw new UsageError(`the product has no ${env} domain in product.config.ts; pass --url`);
  return `https://${domain}`;
}

const hubBase = (args: Args) =>
  typeof args["hub-url"] === "string" ? args["hub-url"].replace(/\/+$/, "") : DEFAULT_LOCAL_HUB;

/** The parts of a product.config.ts the CLI uses. */
export interface ProductInfo {
  slug: string;
  name: string;
  domains: { staging?: string; production?: string };
  billing?: unknown;
}

export function buildRequest(
  command: string,
  args: Args,
  env: Record<string, string | undefined>,
  product?: ProductInfo,
): AdminRequest {
  const domains = product?.domains;
  switch (command) {
    case "hub:register": {
      if (!product) throw new UsageError("--product is required");
      if (!product.billing)
        throw new UsageError(`${product.slug} has no billing in product.config.ts`);
      const body = {
        slug: product.slug,
        name: product.name,
        domains: product.domains,
        billing: product.billing,
      };
      return {
        url: `${hubBase(args)}/admin/products/${encodeURIComponent(product.slug)}`,
        init: {
          method: "PUT",
          headers: bearer(env.HUB_ADMIN_TOKEN, "HUB_ADMIN_TOKEN"),
          body: JSON.stringify(body),
        },
        describe: `register ${product.slug} (domains and plans) with the billing hub`,
      };
    }
    case "hub:products":
      return {
        url: `${hubBase(args)}/admin/products`,
        init: { headers: bearer(env.HUB_ADMIN_TOKEN, "HUB_ADMIN_TOKEN") },
        describe: "list the products registered with the billing hub",
      };
    case "hub:remove": {
      const slug = need(args, "product");
      return {
        url: `${hubBase(args)}/admin/products/${encodeURIComponent(slug)}`,
        init: { method: "DELETE", headers: bearer(env.HUB_ADMIN_TOKEN, "HUB_ADMIN_TOKEN") },
        describe: `remove ${slug} from the billing hub`,
      };
    }
    case "plan:set": {
      const body = {
        orgId: need(args, "org"),
        planKey: need(args, "plan"),
        until: need(args, "until"),
        note: need(args, "note"),
      };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(body.until))
        throw new UsageError("--until must be a date like 2027-03-31");
      const base = productBase(args, domains);
      return {
        url: `${base}/api/admin/plan`,
        init: {
          method: "POST",
          headers: bearer(env.ADMIN_TOKEN, "ADMIN_TOKEN"),
          body: JSON.stringify(body),
        },
        describe: `set ${body.planKey} for org ${body.orgId} until ${body.until}`,
      };
    }
    case "plan:get": {
      const base = productBase(args, domains);
      return {
        url: `${base}/api/admin/plan?orgId=${encodeURIComponent(need(args, "org"))}`,
        init: { headers: bearer(env.ADMIN_TOKEN, "ADMIN_TOKEN") },
        describe: "read the org's plan",
      };
    }
    case "billing:sync": {
      const mode = need(args, "env");
      if (mode !== "test" && mode !== "live") throw new UsageError("--env must be test or live");
      if (mode === "live" && args["confirm-live"] !== true)
        throw new UsageError(
          "live mode creates real plans at the providers: it needs the owner's go-ahead and --confirm-live",
        );
      return {
        url: `${hubBase(args)}/admin/sync-plans`,
        init: {
          method: "POST",
          headers: bearer(env.HUB_ADMIN_TOKEN, "HUB_ADMIN_TOKEN"),
          body: JSON.stringify({ product: need(args, "product"), mode }),
        },
        describe: `create or update ${need(args, "product")}'s plans at the providers (${mode} mode)`,
      };
    }
    case "events:undelivered": {
      const status = typeof args.status === "string" ? args.status : "failed,parked,retrying";
      return {
        url: `${hubBase(args)}/admin/events?status=${encodeURIComponent(status)}`,
        init: { headers: bearer(env.HUB_ADMIN_TOKEN, "HUB_ADMIN_TOKEN") },
        describe: `list ${status} events`,
      };
    }
    case "events:retry": {
      const id = need(args, "id");
      return {
        url: `${hubBase(args)}/admin/events/${encodeURIComponent(id)}/retry`,
        init: { method: "POST", headers: bearer(env.HUB_ADMIN_TOKEN, "HUB_ADMIN_TOKEN") },
        describe: `retry ${id}`,
      };
    }
    case "fake:event": {
      const kind = need(args, "kind");
      if (!["renewed", "payment_failed", "will_not_renew", "ended"].includes(kind))
        throw new UsageError("--kind must be renewed, payment_failed, will_not_renew or ended");
      return {
        url: `${hubBase(args)}/fake/events`,
        init: {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ subscriptionRef: need(args, "subscription"), kind }),
        },
        describe: `emit a fake ${kind} event (local hub only)`,
      };
    }
    default:
      throw new UsageError(`unknown command "${command}"`);
  }
}

export const USAGE = `pnpm admin <command> [options]

  hub:register --product <slug> [--hub-url <url>]      register this product with the shared billing hub
  hub:products [--hub-url <url>]                       list registered products
  hub:remove --product <slug> [--hub-url <url>]
  plan:set --product <slug> --org <id> --plan <key> --until <YYYY-MM-DD> --note "<reference>" [--env local|staging|production] [--url <base>]
  plan:get --product <slug> --org <id> [--env ...] [--url <base>]
  billing:sync --product <slug> --env test|live [--confirm-live] [--hub-url <url>]
  events:undelivered [--status failed,parked,retrying] [--hub-url <url>]
  events:retry --id <event id> [--hub-url <url>]
  fake:event --subscription <ref> --kind renewed|payment_failed|will_not_renew|ended [--hub-url <url>]

Tokens: ADMIN_TOKEN (product routes) and HUB_ADMIN_TOKEN (hub routes) from the environment.`;
