import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  getGitHubCloneUrls,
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
