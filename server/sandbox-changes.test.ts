import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ensureProjectDir, writeFile, readFile, deleteProjectDir, safePath, listTree } from "./sandbox-fs";
import { assertChangeFilesMatch, prepareChangeFiles, withSandboxChangeLock, writeChangeFiles } from "./sandbox-changes";
import { getSandboxExecutionAvailability, runSandboxCommand, sanitizeCommand, startProcess } from "./sandbox-runner";

test("proposing never writes; approval and rollback preserve existing/new files", () => {
  const id = `review-${Date.now()}`;
  ensureProjectDir(id);
  try {
    writeFile(id, "src/index.js", "before");
    const files = prepareChangeFiles(id, {
      summary: "test", commands: [],
      patches: [{ path: "src/index.js", content: "after" }, { path: "src/new.js", content: "new" }],
    });
    assert.equal(readFile(id, "src/index.js"), "before");
    assert.equal(fs.existsSync(safePath(id, "src/new.js")), false);
    writeChangeFiles(id, files);
    assert.equal(readFile(id, "src/index.js"), "after");
    assert.equal(readFile(id, "src/new.js"), "new");
    writeChangeFiles(id, files, true);
    assert.equal(readFile(id, "src/index.js"), "before");
    assert.equal(fs.existsSync(safePath(id, "src/new.js")), false);
  } finally { deleteProjectDir(id); }
});

test("approval and undo reject conflicts without overwriting newer edits", () => {
  const id = `conflict-${Date.now()}`;
  ensureProjectDir(id);
  try {
    writeFile(id, "a.js", "a");
    const files = prepareChangeFiles(id, { summary: "", commands: [], patches: [{ path: "a.js", content: "b" }] });
    writeFile(id, "a.js", "manual");
    assert.throws(() => writeChangeFiles(id, files), /تغير الملف/);
    assert.equal(readFile(id, "a.js"), "manual");
    writeFile(id, "a.js", "a");
    writeChangeFiles(id, files);
    writeFile(id, "a.js", "newer");
    assert.throws(() => assertChangeFilesMatch(id, files, true), /تغير الملف/);
    assert.equal(readFile(id, "a.js"), "newer");
  } finally { deleteProjectDir(id); }
});

test("unsafe, duplicate and conflicting paths are rejected before writes", () => {
  const id = `paths-${Date.now()}`;
  ensureProjectDir(id);
  try {
    for (const filePath of ["../escape.js", "/tmp/escape.js", ".env", "src/.env", ".git/config", "src/.hidden", "cert.pem", "src/secrets.json", "credentials"]) {
      assert.throws(() => prepareChangeFiles(id, { summary: "", commands: [], patches: [{ path: filePath, content: "x" }] }));
    }
    assert.throws(() => prepareChangeFiles(id, { summary: "", commands: [], patches: [{ path: "x", content: "1" }, { path: "x", content: "2" }] }));
    assert.throws(() => prepareChangeFiles(id, { summary: "", commands: [], patches: [{ path: "x", content: "1" }, { path: "x/y", content: "2" }] }));
  } finally { deleteProjectDir(id); }
});

test("nonexistent leaf beneath a symlink cannot escape the project", () => {
  const id = `symlink-${Date.now()}`;
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "qirox-outside-test-"));
  ensureProjectDir(id);
  try {
    fs.symlinkSync(outside, safePath(id, "escape"));
    assert.throws(() => writeFile(id, "escape/new.js", "bad"), /Symlink/);
    assert.equal(fs.existsSync(path.join(outside, "new.js")), false);
    assert.equal(listTree(id).some((entry) => entry.name === "escape"), false);
    assert.throws(() => safePath("../invalid", "file"), /identifier/);
  } finally {
    deleteProjectDir(id);
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("one workspace cannot apply concurrent change operations", async () => {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  const first = withSandboxChangeLock("locked", () => wait);
  await assert.rejects(() => withSandboxChangeLock("locked", async () => {}), /توجد عملية/);
  release();
  await first;
  await withSandboxChangeLock("locked", async () => {});
});

test("execution fails closed without spawning customer code on the platform host", async () => {
  const id = `blocked-${Date.now()}`;
  ensureProjectDir(id);
  try {
    writeFile(id, "index.js", 'require("node:fs").writeFileSync("executed.txt","bad")');
    const result = await runSandboxCommand(id, "node index.js", {});
    assert.equal(result.ok, false);
    assert.match(result.output, /خدمة تشغيل معزولة/);
    assert.equal(getSandboxExecutionAvailability().limitsEnforced, false);
    assert.equal(fs.existsSync(safePath(id, "executed.txt")), false);
    await assert.rejects(() => startProcess(id, "test-owner", { startCmd: "node index.js" }), /خدمة تشغيل معزولة/);
    for (const command of ["npm-malicious", "/tmp/node index.js", "node index.js; cat /etc/passwd"]) {
      assert.throws(() => sanitizeCommand(command));
    }
  } finally { deleteProjectDir(id); }
});
