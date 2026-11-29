import type { ProductRegistry } from "../src/registry";

/** Two products for the hub's tests (the real registry comes from products/*). */
export const testRegistry: ProductRegistry = {
  "alpha-desk": {
    slug: "alpha-desk",
    name: "Alpha Desk",
    domains: { staging: "alpha-staging.example.test", production: "alpha.example.test" },
    billing: {
      trial: { days: 14, limits: { runsPerPeriod: 20 } },
      graceDays: 7,
      plans: [
        {
          key: "firm",
          name: "Firm",
          interval: "monthly",
          limits: { runsPerPeriod: 300 },
          prices: [
            { currency: "NGN", amountMinor: 10000000, provider: "paystack" },
            { currency: "USD", amountMinor: 9900, provider: "stripe" },
          ],
        },
      ],
      oneOff: [],
    },
  },
  "beta-desk": {
    slug: "beta-desk",
    name: "Beta Desk",
    domains: { staging: "beta-staging.example.test", production: "beta.example.test" },
    billing: {
      trial: { days: 14, limits: { runsPerPeriod: 15 } },
      graceDays: 7,
      plans: [
        {
          key: "team",
          name: "Team",
          interval: "monthly",
          limits: { runsPerPeriod: 200 },
          prices: [
            { currency: "NGN", amountMinor: 7500000, provider: "paystack" },
            { currency: "USD", amountMinor: 7900, provider: "stripe" },
          ],
        },
      ],
      oneOff: [],
    },
  },
};
