import * as Schema from "effect/Schema";

/** What the person at this server does on the team. Chosen by them, so a guard rail, not security. */
export const WorkspaceRole = Schema.Literals([
  "product-owner",
  "business-analyst",
  "tech-lead",
  "developer",
]);
export type WorkspaceRole = typeof WorkspaceRole.Type;

/** Product owners and business analysts work on issues and only read the code. */
export const isReadOnlyWorkspaceRole = (role: WorkspaceRole | null | undefined): boolean =>
  role === "product-owner" || role === "business-analyst";

const READ_ONLY_ROLE_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent", "codex"]);

/** Only these agents can be held to a sandbox that has no way to approve a file change. */
export const workspaceRoleAllowsDriver = (
  role: WorkspaceRole | null | undefined,
  driver: string,
): boolean => !isReadOnlyWorkspaceRole(role) || READ_ONLY_ROLE_DRIVERS.has(driver);
