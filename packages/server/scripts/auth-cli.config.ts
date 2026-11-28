// Used only by `pnpm --filter @kit/server auth:schema` to generate src/db/auth-schema.ts with the
// Better Auth CLI. The runtime configuration lives in src/auth/auth.ts and must use the same plugins.
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins";
import { ac, roles } from "../src/auth/permissions";

export const auth = betterAuth({
  database: drizzleAdapter({} as never, { provider: "sqlite" }),
  emailAndPassword: { enabled: true },
  rateLimit: { enabled: true, storage: "database" },
  plugins: [organization({ ac, roles })],
});
