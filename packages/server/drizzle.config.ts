import { defineConfig } from "drizzle-kit";

// Generates SQL migrations from the schema. Products point wrangler's migrations_dir here.
export default defineConfig({
  dialect: "sqlite",
  schema: ["./src/db/schema.ts", "./src/db/auth-schema.ts"],
  out: "./migrations",
});
