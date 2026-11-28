import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements, ownerAc } from "better-auth/plugins/organization/access";

/**
 * The three roles (docs/BUILD_SPEC.md, section 10.4). The server enforces product actions by
 * role; these statements also drive Better Auth's own member and invitation endpoints.
 */
export const statement = {
  ...defaultStatements,
  run: ["create", "review", "approve", "export"],
  reference: ["import"],
  settings: ["update"],
  usage: ["read"],
} as const;

export const ac = createAccessControl(statement);

export const owner = ac.newRole({
  ...ownerAc.statements,
  run: ["create", "review", "approve", "export"],
  reference: ["import"],
  settings: ["update"],
  usage: ["read"],
});

export const reviewer = ac.newRole({
  run: ["create", "review", "approve", "export"],
  reference: ["import"],
});

export const viewer = ac.newRole({
  run: ["export"],
});

export const roles = { owner, reviewer, viewer };
