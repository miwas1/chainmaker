/**
 * pnpm --filter __SLUG__ fixtures
 *
 * Writes the sample replay case and records the scripted model's answer. Replace this with a
 * generator for realistic synthetic documents, like the ones in the other products' scripts folders.
 */
import path from "node:path";
import { recordSyntheticCases } from "@kit/evals/node";
import pack from "../pack";

const lines = [
  { code: "SKU-100", description: "Widget, small", quantity: "12" },
  { code: "SKU-200", description: "Widget, large", quantity: "4" },
  { code: "SKU-999", description: "Unlisted widget", quantity: "1" },
];
const text = [
  "Order ORD-1",
  "",
  ...lines.map((l) => `${l.code} ${l.description} ${l.quantity}`),
].join("\n");

await recordSyntheticCases({
  productDir: path.resolve(import.meta.dirname, ".."),
  pack,
  cases: [
    {
      id: "s01-sample",
      inputs: [
        {
          kind: "document",
          filename: "order.txt",
          bytes: new TextEncoder().encode(text),
          contentType: "text/plain",
        },
      ],
      reference: {
        catalog: {
          filename: "catalog.csv",
          bytes: new TextEncoder().encode(
            "Code,Description\nSKU-100,Widget small\nSKU-200,Widget large\n",
          ),
        },
      },
      expected: {
        summary: { lines: 3, unknownCodes: 1 },
        items: [
          { key: "matched:SKU100", kind: "matched", quantity: 12 },
          { key: "matched:SKU200", kind: "matched", quantity: 4 },
          { key: "unknown_code:SKU999", kind: "unknown_code", quantity: 1 },
        ],
      },
      meta: { tags: ["sample"], settings: { currency: "USD" } },
      scripted: {
        "order.txt": {
          title: { value: "ORD-1", quote: "Order ORD-1", page: null, row: null },
          lines: lines.map((l) => ({
            ...l,
            quote: `${l.code} ${l.description} ${l.quantity}`,
            page: null,
            row: null,
          })),
        },
      },
    },
  ],
});
console.log("Recorded 1 sample case.");
