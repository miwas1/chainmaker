import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { type Args, buildRequest, type ProductInfo, USAGE, UsageError } from "./commands";

const root = path.resolve(import.meta.dirname, "../../..");
const [command, ...rest] = process.argv.slice(2);
if (!command || command === "--help" || command === "-h") {
  console.log(USAGE);
  process.exit(command ? 0 : 1);
}

const { values } = parseArgs({
  args: rest,
  strict: false,
  options: {
    product: { type: "string" },
    org: { type: "string" },
    plan: { type: "string" },
    until: { type: "string" },
    note: { type: "string" },
    env: { type: "string" },
    url: { type: "string" },
    "hub-url": { type: "string" },
    status: { type: "string" },
    id: { type: "string" },
    kind: { type: "string" },
    subscription: { type: "string" },
    "confirm-live": { type: "boolean" },
  },
});

async function productOf(slug: string | undefined): Promise<ProductInfo | undefined> {
  if (!slug) return undefined;
  const file = path.join(root, "products", slug, "product.config.ts");
  if (!existsSync(file)) {
    if (command === "hub:remove") return undefined;
    throw new UsageError(`no product "${slug}" in products/`);
  }
  return (await import(pathToFileURL(file).href)).default as ProductInfo;
}

try {
  const request = buildRequest(
    command,
    values as Args,
    process.env,
    await productOf(values.product as string | undefined),
  );
  console.log(`→ ${request.describe}`);
  const res = await fetch(request.url, request.init);
  const text = await res.text();
  console.log(`${res.status} ${text}`);
  process.exit(res.ok ? 0 : 1);
} catch (error) {
  console.error(
    error instanceof UsageError ? `${error.message}\n\n${USAGE}` : (error as Error).message,
  );
  process.exit(1);
}
