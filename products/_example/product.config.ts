import { defineProductConfig } from "@kit/core";

/** Single source for this product's identity and domains. wrangler.jsonc must agree with it. */
export default defineProductConfig({
  slug: "example",
  name: "Example Product",
  signup: "invite",
  // Placeholder product: never deployed, so no domains.
  domains: {},
});
