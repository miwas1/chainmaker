import { defineProductConfig } from "@kit/core";

/** Single source for this product's identity and domains. wrangler.jsonc must agree with it. */
export default defineProductConfig({
  slug: "__SLUG__",
  name: "__NAME__",
  signup: "open",
  domains: { production: "__DOMAIN__" },
  marketing: {
    pitch: "Replace this pitch with one sentence on the job this product does for the buyer.",
    benefits: [
      "First benefit, in the buyer's words.",
      "Every value links to the line it came from, and anything unclear is flagged.",
      "Exports a file the buyer's team can use straight away.",
    ],
  },
});
