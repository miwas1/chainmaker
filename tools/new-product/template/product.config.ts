import { defineProductConfig } from "@kit/core";

/** Single source for this product's identity and domains. wrangler.jsonc must agree with it. */
export default defineProductConfig({
  slug: "__SLUG__",
  name: "__NAME__",
  signup: "open",
  domains: { staging: "__STAGING_DOMAIN__", production: "__DOMAIN__" },
  // Placeholder plan and prices (minor units). Replace them before going live.
  billing: {
    trial: { days: 14, limits: { runsPerPeriod: 20, pagesPerPeriod: 400, seats: 3 } },
    graceDays: 7,
    plans: [
      {
        key: "standard",
        name: "Standard",
        interval: "monthly",
        limits: { runsPerPeriod: 300, pagesPerPeriod: 6000, seats: 5 },
        prices: [
          { currency: "NGN", amountMinor: 10000000, provider: "paystack" },
          { currency: "USD", amountMinor: 9900, provider: "stripe" },
        ],
      },
    ],
  },
  marketing: {
    pitch: "Replace this pitch with one sentence on the job this product does for the buyer.",
    benefits: [
      "First benefit, in the buyer's words.",
      "Every value links to the line it came from, and anything unclear is flagged.",
      "Exports a file the buyer's team can use straight away.",
    ],
  },
});
