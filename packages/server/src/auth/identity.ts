import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { Context } from "hono";
import * as authSchema from "../db/auth-schema";
import type { KitEnv } from "../env";
import type { Auth } from "./auth";

export type Role = "owner" | "reviewer" | "viewer";

export interface Identity {
  userId: string;
  orgId: string;
  role: Role;
  email?: string;
  name?: string;
}

const RANK: Record<Role, number> = { viewer: 0, reviewer: 1, owner: 2 };

/** A member may hold several roles (comma separated); the strongest one counts. */
export function strongestRole(value: string | null | undefined): Role | null {
  const roles = (value ?? "")
    .split(",")
    .map((r) => r.trim())
    .filter((r): r is Role => r in RANK);
  if (roles.length === 0) return null;
  return roles.reduce((a, b) => (RANK[a] >= RANK[b] ? a : b));
}

export type SessionResult =
  | { kind: "none" }
  | { kind: "no_org"; userId: string; email: string; name: string }
  | { kind: "member"; identity: Identity };

/**
 * Resolves the signed-in user, their active organisation and their role in it from the
 * session cookie. The client never decides access.
 */
export async function sessionIdentity(auth: Auth, env: KitEnv, c: Context): Promise<SessionResult> {
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) return { kind: "none" };
  const user = session.user;
  const orgId = (session.session as { activeOrganizationId?: string | null }).activeOrganizationId;
  if (!orgId) return { kind: "no_org", userId: user.id, email: user.email, name: user.name };
  const db = drizzle(env.DB, { schema: authSchema });
  const [membership] = await db
    .select({ role: authSchema.member.role })
    .from(authSchema.member)
    .where(and(eq(authSchema.member.organizationId, orgId), eq(authSchema.member.userId, user.id)))
    .limit(1);
  const role = strongestRole(membership?.role);
  if (!role) return { kind: "no_org", userId: user.id, email: user.email, name: user.name };
  return {
    kind: "member",
    identity: { userId: user.id, orgId, role, email: user.email, name: user.name },
  };
}

export async function organizationName(env: KitEnv, orgId: string): Promise<string | undefined> {
  const db = drizzle(env.DB, { schema: authSchema });
  const [row] = await db
    .select({ name: authSchema.organization.name })
    .from(authSchema.organization)
    .where(eq(authSchema.organization.id, orgId))
    .limit(1);
  return row?.name;
}
