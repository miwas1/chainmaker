import { defineProductConfig } from "@kit/core";

/**
 * The kit's own test product (packages/kit-tests). It exists so every kit feature is tested
 * end to end: it is never deployed and is not a product idea.
 */
export default defineProductConfig({
  slug: "kit-tests",
  name: "Kit Test Desk",
  signup: "open",
  domains: {},
  billing: {
    trial: { days: 14, limits: { runsPerPeriod: 20, pagesPerPeriod: 400, seats: 3 } },
    graceDays: 7,
    plans: [
      {
        key: "firm",
        name: "Firm",
        interval: "monthly",
        limits: { runsPerPeriod: 300, pagesPerPeriod: 6000, seats: 5 },
        prices: [
          { currency: "NGN", amountMinor: 10000000, provider: "paystack" },
          { currency: "USD", amountMinor: 9900, provider: "stripe" },
        ],
      },
      {
        key: "practice",
        name: "Practice",
        interval: "monthly",
        limits: { runsPerPeriod: 1000, pagesPerPeriod: 20000, seats: 15 },
        prices: [
          { currency: "NGN", amountMinor: 25000000, provider: "paystack" },
          { currency: "USD", amountMinor: 24900, provider: "stripe" },
        ],
      },
    ],
    oneOff: [
      {
        key: "pilot",
        name: "Paid pilot",
        prices: [{ currency: "NGN", amountMinor: 50000000, provider: "paystack" }],
        grants: { plan: "firm", days: 30 },
      },
    ],
  },
  marketing: {
    pitch: "A small order desk the kit is tested through.",
    benefits: [
      "Reads orders from PDFs, emails and spreadsheets.",
      "Matches codes to the catalog and learns customer part numbers.",
      "Exports reviewed lines as CSV.",
    ],
  },
});
