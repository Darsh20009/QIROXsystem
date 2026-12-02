import assert from "node:assert/strict";
import test from "node:test";
import { canAccessSandboxProject } from "./sandbox-access";

const project = { ownerId: "owner-1", sourceProjectId: "client-project-4" };

test("sandbox access is limited to the owner, administrators, and assigned project developers", () => {
  assert.equal(canAccessSandboxProject({ id: "owner-1", role: "employee" }, project), true);
  assert.equal(canAccessSandboxProject({ id: "owner-2", role: "admin" }, project), true);
  assert.equal(canAccessSandboxProject({ id: "developer-3", role: "developer" }, project, true), true);
  assert.equal(canAccessSandboxProject({ id: "outsider", role: "employee" }, project), false);
  assert.equal(canAccessSandboxProject(null, project), false);
});
