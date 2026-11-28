import { type ParseError, parse } from "jsonc-parser";

/**
 * Before a deploy: the target environment must exist and hold no placeholders (database IDs,
 * account ID, workers.dev subdomain, example.com hostnames). Values are never printed, only
 * where the placeholder is.
 */
const PLACEHOLDER =
  /REPLACE_WITH_[A-Z_]+|00000000-0000-0000-0000-000000000000|(?:^|[./"])example\.com\b/;

export function placeholderPaths(value: unknown, path = ""): string[] {
  if (typeof value === "string") return PLACEHOLDER.test(value) ? [path || "(root)"] : [];
  if (Array.isArray(value)) return value.flatMap((v, i) => placeholderPaths(v, `${path}[${i}]`));
  if (value && typeof value === "object")
    return Object.entries(value).flatMap(([k, v]) =>
      placeholderPaths(v, path ? `${path}.${k}` : k),
    );
  return [];
}

export function checkWranglerEnv(wranglerText: string, env: string): string[] {
  const errors: ParseError[] = [];
  const config = parse(wranglerText, errors, { allowTrailingComma: true }) as {
    env?: Record<string, unknown>;
  };
  if (errors.length > 0) return ["wrangler.jsonc is not valid JSONC"];
  const block = config.env?.[env];
  if (!block) return [`wrangler.jsonc has no env.${env}`];
  return placeholderPaths(block, `env.${env}`).map((p) => `${p} still holds a placeholder`);
}

export function checkDomains(
  domains: { staging?: string; production?: string },
  env: string,
): string[] {
  if (env !== "staging" && env !== "production") return [];
  const domain = domains[env];
  if (!domain) return [`product.config.ts has no ${env} domain`];
  return PLACEHOLDER.test(domain) ? [`product.config.ts domains.${env} is a placeholder`] : [];
}
