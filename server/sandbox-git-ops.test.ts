import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  findCredentialLeak,
  getGitHubCloneUrls,
  getUnsafeGitPathReason,
  getWorkspaceGitDiff,
  isProtectedGitBranch,
  normalizeGitBranch,
  projectHasVisibleFiles,
  replaceDirectoryFromClone,
  sanitizeGitOperationError,
} from "./sandbox-git-ops";

test("only visible project files trigger replacement confirmation", () => {
  assert.equal(projectHasVisibleFiles([{ type: "directory", children: [{ type: "file" }] }]), true);
  assert.equal(projectHasVisibleFiles([{ type: "directory", children: [] }]), false);
});

test("GitHub imports accept only clean HTTPS repository URLs and redact credentials", () => {
  const urls = getGitHubCloneUrls("https://github.com/acme/app.git", "test-secret");
  assert.equal(urls.publicUrl, "https://github.com/acme/app.git");
  assert.equal(new URL(urls.cloneUrl).password, "test-secret");
  assert.throws(() => getGitHubCloneUrls("https://example.com/acme/app"));
  assert.throws(() => getGitHubCloneUrls("https://user:pass@github.com/acme/app"));
  assert.equal(normalizeGitBranch("feature/header-v2"), "feature/header-v2");
  assert.throws(() => normalizeGitBranch("--upload-pack=evil"));
  assert.throws(() => normalizeGitBranch("feature/../main"));
  assert.equal(sanitizeGitOperationError(new Error(urls.cloneUrl), "test-secret").includes("test-secret"), false);
});

test("GitHub push review blocks credential files and recognizable secrets", () => {
  assert.match(getUnsafeGitPathReason(".env.local") || "", /اعتماد/);
  assert.match(getUnsafeGitPathReason("certificates/release.p12") || "", /اعتماد/);
  assert.equal(getUnsafeGitPathReason(".env.example"), null);
  assert.equal(getUnsafeGitPathReason("src/App.tsx"), null);
  assert.equal(findCredentialLeak("GH_TOKEN=ghp_123456789012345678901234567890123456"), "رمز GitHub");
  assert.equal(findCredentialLeak("const key = 'AIza12345678901234567890123456789012345'"), "مفتاح Google API");
  assert.equal(findCredentialLeak("API_KEY=your_example_value_goes_here"), null);
});

test("feature branch protection blocks the configured and GitHub default branches", () => {
  assert.equal(isProtectedGitBranch("qirox/workspace-12345678", "main", "main"), false);
  assert.equal(isProtectedGitBranch("develop", "main", "develop"), true);
  assert.equal(isProtectedGitBranch("MAIN", "main", "main"), true);
});

test("workspace diff includes new and modified files without changing Git staging", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qirox-git-diff-test-"));
  try {
    execFileSync("git", ["init", root], { stdio: "ignore" });
    execFileSync("git", ["-C", root, "config", "user.name", "QIROX Test"], { stdio: "ignore" });
    execFileSync("git", ["-C", root, "config", "user.email", "qirox-test@example.invalid"], { stdio: "ignore" });
    await fs.writeFile(path.join(root, "existing.txt"), "before\n");
    execFileSync("git", ["-C", root, "add", "existing.txt"], { stdio: "ignore" });
    execFileSync("git", ["-C", root, "commit", "-m", "base"], { stdio: "ignore" });
    await fs.writeFile(path.join(root, "existing.txt"), "after\n");
    await fs.writeFile(path.join(root, "new.txt"), "new file\n");

    const diff = await getWorkspaceGitDiff(root);
    const status = execFileSync("git", ["-C", root, "status", "--porcelain"], { encoding: "utf8" });
    assert.match(diff, /existing\.txt/);
    assert.match(diff, /new\.txt/);
    assert.match(status, /^\s*M existing\.txt/m);
    assert.match(status, /^\?\? new\.txt/m);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("failed clone leaves the existing workspace unchanged", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qirox-git-test-"));
  const destination = path.join(root, "workspace");
  await fs.mkdir(destination);
  await fs.writeFile(path.join(destination, "keep.txt"), "original");
  try {
    await assert.rejects(() => replaceDirectoryFromClone(
      destination,
      async () => { throw new Error("clone failed"); },
      async () => {},
    ), /clone failed/);
    assert.equal(await fs.readFile(path.join(destination, "keep.txt"), "utf8"), "original");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("post-import failure restores the original workspace and runs resync", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qirox-git-test-"));
  const destination = path.join(root, "workspace");
  await fs.mkdir(destination);
  await fs.writeFile(path.join(destination, "keep.txt"), "original");
  let rollbackSynced = false;
  try {
    await assert.rejects(() => replaceDirectoryFromClone(
      destination,
      async (temporaryPath) => {
        await fs.mkdir(temporaryPath);
        await fs.writeFile(path.join(temporaryPath, "new.txt"), "new");
      },
      async () => { throw new Error("database sync failed"); },
      async () => { rollbackSynced = true; },
    ), /database sync failed/);
    assert.equal(await fs.readFile(path.join(destination, "keep.txt"), "utf8"), "original");
    assert.equal(rollbackSynced, true);
    assert.equal(await fs.access(path.join(destination, "new.txt")).then(() => true, () => false), false);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
