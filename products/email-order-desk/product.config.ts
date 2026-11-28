import { defineProductConfig } from "@kit/core";

/** Single source for this product's identity and domains. wrangler.jsonc must agree with it. */
export default defineProductConfig({
  slug: "email-order-desk",
  name: "Order Desk",
  signup: "open",
  domains: { production: "orders.example.com" },
  marketing: {
    pitch:
      "Turn customer order emails and PDFs into draft order lines your desk checks once, instead of retyping every line.",
    benefits: [
      "Forward orders to your own address; body and attachments are read in any customer's layout.",
      "Customer part numbers map to your SKUs, and every correction is remembered for next time.",
      "Units and pack sizes are converted in code; a missing or conflicting unit always stops the line.",
      "Exports a CSV laid out for your order system's import.",
    ],
  },
});
