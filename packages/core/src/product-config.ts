import { z } from "zod";
import { BillingConfigSchema } from "./billing-config";

/**
 * Worker names and product slugs: lowercase letters, digits and dashes, starting with a letter.
 * The slug is also the Worker `name` in the product's wrangler.jsonc.
 */
const slug = z
  .string()
  .regex(
    /^[a-z][a-z0-9-]{0,62}$/,
    "use lowercase letters, digits and dashes, starting with a letter",
  );

/** A bare hostname such as `reconcile.example.com`: no scheme, path, port or wildcard. */
const hostname = z
  .string()
  .regex(
    /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/,
    "use a bare lowercase hostname such as app.example.com",
  );

export const ProductConfigSchema = z
  .object({
    slug,
    /** Display name used on public pages and in the app shell. */
    name: z.string().min(1).max(80),
    /**
     * The product's own domain per deployed environment. Local development runs on localhost.
     * Production attaches the Worker to this hostname as a Custom Domain.
     */
    domains: z
      .object({
        staging: hostname.optional(),
        production: hostname.optional(),
      })
      .strict()
      .default({}),
    /** Addresses on the product's own domain. */
    mail: z
      .object({
        /** Local part of the outbound sender, e.g. `no-reply` gives `no-reply@<domain>`. */
        fromLocalPart: z
          .string()
          .regex(/^[a-z0-9][a-z0-9._-]*$/)
          .default("no-reply"),
        /** Subdomain that receives intake mail (Phase 7), e.g. `in` gives `in.<domain>`. */
        intakeSubdomain: z
          .string()
          .regex(/^[a-z0-9][a-z0-9-]*$/)
          .default("in"),
      })
      .strict()
      .default({ fromLocalPart: "no-reply", intakeSubdomain: "in" }),
    /** `open`: anyone can create an org and start a trial. `invite`: the operator creates orgs. */
    signup: z.enum(["open", "invite"]),
    /** Plans, trial and grace period (Phase 8). Without it the product has no billing. */
    billing: BillingConfigSchema.optional(),
    /** Public home page copy (section 10.6). */
    marketing: z
      .object({
        pitch: z.string().min(1).max(200),
        benefits: z.array(z.string().min(1).max(160)).min(3).max(5),
      })
      .strict()
      .optional(),
  })
  .strict();

export type ProductConfigInput = z.input<typeof ProductConfigSchema>;
export type ProductConfig = z.output<typeof ProductConfigSchema>;

export type ProductEnvironment = "staging" | "production";

/**
 * Validates a product's config and fills defaults. Throws with every problem listed if the
 * config is invalid, so a bad `product.config.ts` fails the build and the tests.
 *
 */
export function defineProductConfig(input: ProductConfigInput): ProductConfig {
  const result = ProductConfigSchema.safeParse(input);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid product config:\n${problems}`);
  }
  return result.data;
}

/** The outbound sender address for an environment, or undefined if it has no domain yet. */
export function mailFrom(config: ProductConfig, env: ProductEnvironment): string | undefined {
  const domain = config.domains[env];
  return domain ? `${config.mail.fromLocalPart}@${domain}` : undefined;
}
