/**
 * pnpm --filter email-order-desk send-test-email --to <intake address> [--port 5173]
 *
 * Posts a sample order (fixture o02: email body plus PDF) to the local email endpoint of a
 * running dev server, as Email Routing would deliver it. Local development only.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { buildRawEmail } from "@kit/testing";

const { values } = parseArgs({
  options: {
    to: { type: "string" },
    from: { type: "string", default: "purchasing@northgate-fm.example" },
    port: { type: "string", default: "5173" },
  },
});
if (!values.to) {
  console.log(
    "Usage: pnpm --filter email-order-desk send-test-email --to <intake address> [--port 5173]",
  );
  process.exit(1);
}
const dir = path.resolve(import.meta.dirname, "../fixtures/cases/o02-northgate-pdf-clean/inputs");
const fixture = readFileSync(path.join(dir, "email.txt"), "utf8");
const raw = buildRawEmail({
  from: `"Priya Shah" <${values.from}>`,
  to: "orders@in.orders.example.com",
  subject: "Order NG-77120",
  text: fixture.slice(fixture.indexOf("\n\n") + 2),
  attachments: [
    {
      filename: "po-ng-77120.pdf",
      contentType: "application/pdf",
      bytes: readFileSync(path.join(dir, "po-ng-77120.pdf")),
    },
  ],
});
const url = new URL(`http://localhost:${values.port}/cdn-cgi/local/email`);
url.searchParams.set("from", values.from ?? "");
url.searchParams.set("to", values.to);
const res = await fetch(url, { method: "POST", body: raw });
console.log(`${res.status} ${res.statusText} ${await res.text()}`.trim());
