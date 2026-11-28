import type { CheckContext, InputDefinition, ReferenceDefinition } from "@kit/core";
import { orderPrompt } from "./prompts/order";
import {
  type AliasRow,
  AliasRowSchema,
  aliasKey,
  type CatalogRow,
  CatalogRowSchema,
  type CustomerRow,
  CustomerRowSchema,
  normalizeAliasKey,
  OrderSchema,
} from "./schemas";

export const inputs = {
  order: {
    label: "Order (email, PDF, spreadsheet or scan)",
    accept: ["pdf", "image", "xlsx", "csv", "text"],
    many: true,
    extract: { schema: OrderSchema, prompt: orderPrompt, tier: "balanced" },
  },
} satisfies Record<string, InputDefinition>;

export const reference = {
  catalog: {
    label: "Product catalog",
    rowSchema: CatalogRowSchema,
    columns: {
      sku: ["SKU", "Item code", "Product code", "Code"],
      description: ["Description", "Product", "Name"],
      unit: ["Unit", "UOM", "Unit of measure", "Selling unit"],
      packSize: ["Pack size", "Pack qty", "Qty per unit", "Pack"],
    },
    key: (row: CatalogRow) => row.sku,
    importFrom: ["csv", "xlsx"],
  },
  customers: {
    label: "Customers",
    rowSchema: CustomerRowSchema,
    columns: {
      account: ["Account", "Account number", "Customer code", "Code"],
      name: ["Name", "Customer", "Customer name"],
      emails: ["Email", "Emails", "Order emails", "Email domains"],
    },
    key: (row: CustomerRow) => row.account,
    importFrom: ["csv", "xlsx"],
  },
  aliases: {
    label: "Customer part numbers",
    rowSchema: AliasRowSchema,
    columns: {
      customer: ["Customer", "Account", "Customer account"],
      partNumber: ["Customer part number", "Part number", "Their code"],
      sku: ["SKU", "Our code", "Item code"],
    },
    key: (row: AliasRow) => aliasKey(row.customer, row.partNumber),
    normalizeKey: normalizeAliasKey,
    importFrom: ["csv", "xlsx"],
  },
} satisfies Record<
  string,
  ReferenceDefinition<CatalogRow> | ReferenceDefinition<CustomerRow> | ReferenceDefinition<AliasRow>
>;

export type Ctx = CheckContext<typeof inputs, typeof reference>;
