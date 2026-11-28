import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import type { ProductConfig } from "@kit/core";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { organization } from "better-auth/plugins";
import { and, asc, eq, gt } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { createOrgData } from "../data";
import * as authSchema from "../db/auth-schema";
import type { KitEnv } from "../env";
import type { Mailer } from "./mailer";
import { ac, roles } from "./permissions";

/** Local-only fallback so `pnpm dev` works before AUTH_SECRET is set in .dev.vars. */
const DEV_SECRET = "kit-local-development-secret-not-for-production-0000";

export interface AuthOptions {
  config: ProductConfig;
  mailer: Mailer;
}

const isLocal = (url: string) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url);

function secretFor(env: KitEnv, appUrl: string): string {
  if (env.AUTH_SECRET) return env.AUTH_SECRET;
  if (isLocal(appUrl)) return DEV_SECRET;
  throw new Error("AUTH_SECRET is not set");
}

/**
 * Better Auth for one product: email and password, organizations with the owner / reviewer /
 * viewer roles, invitations by email, and rate limits on the auth routes. Wrapped here so it
 * can be replaced (section 3).
 */
export function createAuth(env: KitEnv, options: AuthOptions) {
  const db = drizzle(env.DB, { schema: authSchema });
  const appUrl = env.APP_URL ?? "http://localhost:5173";
  const { config, mailer } = options;
  return betterAuth({
    appName: config.name,
    // Local development runs on any localhost port, so the origin comes from the request there.
    baseURL: isLocal(appUrl) ? undefined : appUrl,
    basePath: "/api/auth",
    secret: secretFor(env, appUrl),
    trustedOrigins: (request) => {
      const origin = request?.headers.get("origin") ?? "";
      return isLocal(appUrl) && isLocal(origin) ? [appUrl, origin] : [appUrl];
    },
    // D1 has no transactions (Better Auth docs, Email & Password).
    database: drizzleAdapter(db, { provider: "sqlite", schema: authSchema, transaction: false }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      async sendResetPassword({ user, url }) {
        await mailer.send({
          to: user.email,
          subject: `Reset your ${config.name} password`,
          text: `Someone asked to reset the password for ${user.email}.\n\nReset it here: ${url}\n\nIf this wasn't you, ignore this email.`,
        });
      },
    },
    rateLimit: {
      enabled: env.AUTH_RATE_LIMIT !== "off",
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-up/email": { window: 300, max: 5 },
        "/request-password-reset": { window: 300, max: 3 },
      },
    },
    advanced: {
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      useSecureCookies: appUrl.startsWith("https://"),
    },
    hooks: {
      after: createAuthMiddleware(async (ctx) => {
        // Audit sign-ins against the organisation the session starts in (IDs only).
        if (ctx.path !== "/sign-in/email") return;
        const created = ctx.context.newSession as {
          session: { userId: string; activeOrganizationId?: string | null };
        } | null;
        const orgId = created?.session.activeOrganizationId;
        if (created && orgId) {
          await createOrgData(env, orgId).audit.write({
            userId: created.session.userId,
            action: "auth.sign_in",
          });
        }
      }),
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-up/email" || config.signup !== "invite") return;
        const email = String(
          (ctx.body as { email?: string } | undefined)?.email ?? "",
        ).toLowerCase();
        const [pending] = await db
          .select({ id: authSchema.invitation.id })
          .from(authSchema.invitation)
          .where(
            and(
              eq(authSchema.invitation.email, email),
              eq(authSchema.invitation.status, "pending"),
              gt(authSchema.invitation.expiresAt, new Date()),
            ),
          )
          .limit(1);
        if (!pending)
          throw new APIError("FORBIDDEN", {
            message: "Sign-up is by invitation only. Ask your organisation's owner to invite you.",
          });
      }),
    },
    databaseHooks: {
      session: {
        create: {
          // Start each session in the user's first organisation.
          async before(session) {
            if ((session as { activeOrganizationId?: string | null }).activeOrganizationId)
              return { data: session };
            const [first] = await db
              .select({ organizationId: authSchema.member.organizationId })
              .from(authSchema.member)
              .where(eq(authSchema.member.userId, session.userId))
              .orderBy(asc(authSchema.member.createdAt))
              .limit(1);
            return { data: { ...session, activeOrganizationId: first?.organizationId ?? null } };
          },
        },
      },
    },
    plugins: [
      organization({
        ac,
        roles,
        creatorRole: "owner",
        allowUserToCreateOrganization: config.signup === "open",
        async sendInvitationEmail(data) {
          const link = `${appUrl}/accept-invitation/${data.id}`;
          await mailer.send({
            to: data.email,
            subject: `You're invited to ${data.organization.name} on ${config.name}`,
            text: `${data.inviter.user.name} invited you to join ${data.organization.name} on ${config.name} as ${data.role}.\n\nAccept the invitation: ${link}`,
          });
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
