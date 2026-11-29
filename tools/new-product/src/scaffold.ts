import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

export interface ScaffoldOptions {
  /** Repository root (contains products/). */
  root: string;
  slug: string;
  domain: string;
  /** Display name. Defaults to the slug in title case. */
  name?: string;
  /** Wrangler compatibility date. Defaults to the one the existing products use. */
  compatibilityDate?: string;
  /** Staging hostname. Defaults to "<first label>-staging.<rest>". */
  stagingDomain?: string;
}

/** orders.example.com → orders-staging.example.com (same zone, one level deep). */
export function stagingDomainFor(domain: string): string {
  const [first, ...rest] = domain.split(".");
  return rest.length > 1 ? `${first}-staging.${rest.join(".")}` : `staging.${domain}`;
}

// Slugs become Worker, D1 and R2 names ("<slug>-production-files" must stay within 63 chars).
const SLUG = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const HOSTNAME =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
const RESERVED = new Set(["kit", "billing-hub", "admin", "api", "test", "template"]);

export const TEMPLATE_DIR = path.resolve(import.meta.dirname, "../template");

/** Problems with the requested slug, domain and name. Empty when they can be used. */
export function validateOptions(
  options: Pick<ScaffoldOptions, "slug" | "domain" | "name">,
): string[] {
  const problems: string[] = [];
  const { slug, domain, name } = options;
  if (!SLUG.test(slug))
    problems.push(
      `slug "${slug}" must be lowercase letters, digits and single dashes, starting with a letter`,
    );
  if (slug.length < 3 || slug.length > 40) problems.push("slug must be 3 to 40 characters");
  if (RESERVED.has(slug)) problems.push(`slug "${slug}" is reserved`);
  if (!HOSTNAME.test(domain))
    problems.push(
      `domain "${domain}" must be a lowercase hostname like app.example.com (no scheme or path)`,
    );
  if (name !== undefined && (!name.trim() || /["\\<>`$]/.test(name)))
    problems.push('name must be non-empty and must not contain " \\ < > ` or $');
  return problems;
}

export function titleCase(slug: string): string {
  return slug
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * Reads the compatibility date the existing products use (or, before the first product, the
 * kit's test product), so new products start on a date the installed runtime supports.
 */
export function currentCompatibilityDate(root: string): string {
  const productsDir = path.join(root, "products");
  const candidates = [
    ...(existsSync(productsDir)
      ? readdirSync(productsDir)
          .sort()
          .map((d) => path.join(productsDir, d, "wrangler.jsonc"))
      : []),
    path.join(root, "packages", "kit-tests", "wrangler.jsonc"),
  ];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    const match = readFileSync(file, "utf8").match(/"compatibility_date":\s*"(\d{4}-\d{2}-\d{2})"/);
    if (match?.[1]) return match[1];
  }
  return new Date().toISOString().slice(0, 10);
}

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

/**
 * Copies the template into products/<slug> and fills in the placeholders. Returns the product
 * directory and the files written (relative to it). Refuses to overwrite an existing folder.
 */
export function scaffoldProduct(options: ScaffoldOptions): { productDir: string; files: string[] } {
  const problems = validateOptions(options);
  if (problems.length > 0) throw new Error(problems.join("\n"));
  const productDir = path.join(options.root, "products", options.slug);
  if (existsSync(productDir)) throw new Error(`products/${options.slug} already exists`);

  const values: Record<string, string> = {
    __SLUG__: options.slug,
    __NAME__: options.name?.trim() ?? titleCase(options.slug),
    __DOMAIN__: options.domain,
    __STAGING_DOMAIN__: options.stagingDomain ?? stagingDomainFor(options.domain),
    __DATE__: options.compatibilityDate ?? currentCompatibilityDate(options.root),
  };
  cpSync(TEMPLATE_DIR, productDir, { recursive: true });
  const files = listFiles(productDir);
  for (const file of files) {
    if (file.endsWith(".gitkeep")) continue;
    const text = readFileSync(file, "utf8");
    const filled = text.replace(
      /__(SLUG|NAME|STAGING_DOMAIN|DOMAIN|DATE)__/g,
      (token) => values[token] ?? token,
    );
    if (filled !== text) writeFileSync(file, filled);
  }
  return { productDir, files: files.map((f) => path.relative(productDir, f)).sort() };
}
