const SANDBOX_ADMIN_ROLES = new Set(["admin", "manager", "cto"]);

export function canAccessSandboxProject(user: any, project: any, isProjectDeveloper = false): boolean {
  if (!user || !project) return false;
  const userId = String(user._id || user.id || "");
  const ownerId = String(project.ownerId || "");
  return SANDBOX_ADMIN_ROLES.has(String(user.role || ""))
    || Boolean(userId && ownerId && userId === ownerId)
    || isProjectDeveloper;
}
