import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import { createSandboxEnvironment } from "./sandbox-env";
import { deleteProjectDir, getProjectDir } from "./sandbox-fs";

test("workspace processes receive their own variables, not host credentials", async () => {
  const projectId = `env-test-${Date.now()}`;
  try {
    const env = createSandboxEnvironment(
      projectId,
      {
        DATABASE_URL: "project-owned-value",
        NODE_OPTIONS: "--require=hostile.js",
        PATH: "/attacker/bin",
        LD_PRELOAD: "/tmp/injected.so",
      },
      { PORT: "6123" },
      {
        PATH: "/usr/bin:/bin",
        LANG: "C.UTF-8",
        MONGODB_URI: "host-database-secret",
        SESSION_SECRET: "host-session-secret",
      },
    );

    assert.equal(env.DATABASE_URL, "project-owned-value");
    assert.equal(env.PORT, "6123");
    assert.equal(env.MONGODB_URI, undefined);
    assert.equal(env.SESSION_SECRET, undefined);
    assert.equal(env.NODE_OPTIONS, undefined);
    assert.equal(env.LD_PRELOAD, undefined);
    assert.equal(env.PATH, "/usr/bin:/bin");
    assert.equal(env.HOME.startsWith(getProjectDir(projectId)), true);
    assert.equal(env.TMPDIR.startsWith(getProjectDir(projectId)), true);
  } finally {
    deleteProjectDir(projectId);
    await fs.rm(getProjectDir(projectId), { recursive: true, force: true }).catch(() => {});
  }
});
