import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { ensureProjectDir, getProjectDir, deleteProjectDir, writeFile } from "./sandbox-fs";
import { collectRuntimeFiles, createOutputRedactor, E2B_TRIAL, remoteProjectEnvironment, type UploadFile } from "./sandbox-e2b-policy";
import { E2BRuntime, type RemoteLease, type RemoteLeaseStore, type RemoteProvider, type RemoteSandbox } from "./sandbox-e2b-runtime";
import { privatePreviewHeaders } from "./sandbox-e2b-preview";

function memoryStore() {
  let active: RemoteLease | null = null;
  let busyCommand = "";
  const store: RemoteLeaseStore = {
    async reserve(lease) { if (active) return false; active = { ...lease }; return true; },
    async get(id) { return active?.projectId === id ? { ...active } : null; },
    async save(lease) { assert.equal(active?.leaseId, lease.leaseId); active = { ...lease }; },
    async release(lease) { if (active?.leaseId === lease.leaseId) active = null; },
    async claimCommand(lease, id) { if (active?.leaseId !== lease.leaseId || busyCommand) return false; busyCommand = id; return true; },
    async finishCommand(_lease, id) { if (busyCommand === id) busyCommand = ""; },
  };
  return { store, current: () => active };
}

function fakeProvider() {
  const actions: string[] = [];
  const files: UploadFile[][] = [];
  let previewProbe = true;
  const sandbox: RemoteSandbox = {
    id: "fake-remote-id",
    async upload(value) { files.push(value); actions.push("upload"); },
    async verify() { actions.push("verify"); return { cpuCount: 2, memoryMB: 512, privateTraffic: true }; },
    async run(command, options) {
      actions.push(`run:${command}:${options.background}`);
      options.stdout("output ");
      options.stdout("continues");
      return options.background
        ? { pid: 71, wait: () => new Promise(() => {}) }
        : { exitCode: 0 };
    },
    async probe() { return previewProbe; },
    async kill() { actions.push("kill"); },
    preview() { return { url: "https://3000-fake.e2b.app", token: "private-test-token" }; },
  };
  const provider: RemoteProvider = {
    async create() { actions.push("create"); return sandbox; },
    async connect() { actions.push("connect"); return sandbox; },
    async kill() { actions.push("kill"); },
  };
  return { provider, sandbox, actions, files, setProbe(value: boolean) { previewProbe = value; } };
}

function runtime(enabled: () => boolean) {
  const db = memoryStore();
  const remote = fakeProvider();
  const logs: string[] = [];
  const instance = new E2BRuntime(
    db.store, remote.provider, () => [{ path: `${E2B_TRIAL.cwd}/index.js`, data: Buffer.from("safe demo") }],
    command => command, enabled, (_owner, _project, _stream, text) => logs.push(text),
  );
  return { instance, db, remote, logs };
}

test("trial refuses operation before consuming remote resources", async () => {
  const { instance, remote } = runtime(() => false);
  await assert.rejects(instance.start("project", "owner", { startCmd: "node index.js" }), /لم يُفعّل/);
  await assert.rejects(instance.command("project", "owner", "npm test"), /لم يُفعّل/);
  assert.deepEqual(remote.actions, []);
});

test("start uploads only bounded files, checks private network and resource ceilings, then stops", async () => {
  const { instance, db, remote } = runtime(() => true);
  const started = await instance.start("project", "owner", { startCmd: "node index.js" });
  assert.deepEqual(started, { port: 3000, pid: 71 });
  assert.equal(db.current()?.phase, "running");
  assert.deepEqual(remote.actions.slice(0, 3), ["create", "verify", "upload"]);
  assert.equal((await instance.status("project")).isRunning, true);
  assert.equal((await instance.preview("project")).token, "private-test-token");
  await instance.stop("project");
  assert.equal(db.current(), null);
  assert.equal(remote.actions.at(-1), "kill");
});

test("a provider outside the trial profile is killed before any customer command", async () => {
  const { instance, db, remote } = runtime(() => true);
  remote.provider.create = async () => ({
    ...remote.sandbox,
    async verify() { return { cpuCount: 4, memoryMB: 8192, privateTraffic: false }; },
  });
  await assert.rejects(instance.start("project", "owner", { startCmd: "node index.js" }), /تعذر تجهيز مساحة التشغيل/);
  assert.equal(db.current(), null);
  assert.equal(remote.actions.some(value => value.startsWith("run:")), false);
});

test("commands get an isolated one-shot lease and scoped environment variables", async () => {
  const { instance, db, remote } = runtime(() => true);
  const result = await instance.command("project", "owner", "npm test", {
    API_TOKEN: "private value", E2B_API_KEY: "must-not-pass", NODE_OPTIONS: "blocked",
  });
  assert.equal(result.ok, true);
  assert.match(result.output, /output continues/);
  assert.equal(db.current(), null);
  assert.equal(remote.actions.filter(value => value === "create").length, 1);
  assert.equal(remote.actions.at(-1), "kill");
  const env: Record<string, string> = remoteProjectEnvironment({ API_TOKEN: "allowed", E2B_API_KEY: "blocked", NODE_OPTIONS: "blocked" });
  assert.equal(env.API_TOKEN, "allowed");
  assert.equal("E2B_API_KEY" in env, false);
  assert.equal("NODE_OPTIONS" in env, false);
  assert.equal(env.PORT, "3000");
});

test("secret redaction spans SDK output chunks", () => {
  const output: string[] = [];
  const redact = createOutputRedactor(["super-secret-value"], text => output.push(text));
  redact.push("before super-sec");
  redact.push("ret-value after");
  redact.flush();
  assert.equal(output.join(""), "before [REDACTED] after");
});

test("project upload skips hidden environment files and rejects links and oversized content", () => {
  const id = `e2b-policy-${Date.now()}`;
  ensureProjectDir(id);
  try {
    writeFile(id, "index.js", "console.log('ok')");
    writeFile(id, ".env", "MONGODB_URI=private");
    writeFile(id, "credentials.txt", "private");
    const uploaded = collectRuntimeFiles(id);
    assert.deepEqual(uploaded.map(file => file.path), [`${E2B_TRIAL.cwd}/index.js`]);
    const root = getProjectDir(id);
    fs.symlinkSync("/etc/passwd", `${root}/linked.txt`);
    assert.throws(() => collectRuntimeFiles(id), /الروابط الرمزية/);
  } finally { deleteProjectDir(id); }
});

test("the preview response permits only a sandboxed same-QIROX-origin document", () => {
  const headers = privatePreviewHeaders("https://qirox.example", "abc");
  assert.match(headers["content-security-policy"], /^sandbox allow-scripts allow-forms;/);
  assert.doesNotMatch(headers["content-security-policy"], /allow-same-origin/);
  assert.match(headers["content-security-policy"], /frame-ancestors 'self'/);
  assert.equal(headers["cache-control"], "private, no-store");
});
