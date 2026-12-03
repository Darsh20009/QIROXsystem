import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import express from "express";
import mongoose from "mongoose";
import { registerSandboxReviewRoutes } from "./sandbox-review-routes";
import { container, TOKENS, FeatureFlagEngine, FeatureFlag } from "./infrastructure";
import { SandboxAgentChangeSetModel, SandboxProjectModel, SandboxFileModel } from "./models/sandbox";
import { ensureProjectDir, writeFile, readFile, deleteProjectDir } from "./sandbox-fs";

test("review HTTP lifecycle: gated, authorized, proposal, apply, conflict, rollback, reject", async () => {
  const id = new mongoose.Types.ObjectId().toString();
  const ownerId = new mongoose.Types.ObjectId().toString();
  const flags = new FeatureFlagEngine({});
  container.register(TOKENS.FeatureFlags, flags);
  const project: any = { _id: id, ownerId, entryFile: "a.js", startCmd: "node a.js", installCmd: "", buildCmd: "" };
  const changes = new Map<string, any>();
  const diskDocs = new Map<string, string>();
  const originals: Array<() => void> = [];
  function stub(model: any, key: string, value: any) {
    const original = model[key];
    model[key] = value;
    originals.push(() => { model[key] = original; });
  }
  stub(SandboxAgentChangeSetModel, "find", () => ({
    sort: () => ({ limit: () => ({ lean: async () => [...changes.values()] }) }),
  }));
  stub(SandboxAgentChangeSetModel, "countDocuments", async () => [...changes.values()].filter((c) => c.status === "pending").length);
  stub(SandboxAgentChangeSetModel, "create", async (data: any) => {
    const change = { ...data, _id: new mongoose.Types.ObjectId().toString(), createdAt: new Date() };
    changes.set(change._id, change);
    return change;
  });
  stub(SandboxAgentChangeSetModel, "findOne", async (query: any) => {
    const change = changes.get(String(query._id));
    return change && String(change.projectId) === String(query.projectId) ? change : null;
  });
  stub(SandboxAgentChangeSetModel, "updateOne", async (query: any, update: any) => {
    const change = changes.get(String(query._id));
    if (!change || (query.status && change.status !== query.status)) return { modifiedCount: 0 };
    Object.assign(change, update.$set);
    return { modifiedCount: 1 };
  });
  stub(SandboxProjectModel, "findById", () => ({ lean: async () => project }));
  stub(SandboxProjectModel, "updateOne", async (_query: any, update: any) => { Object.assign(project, update.$set); });
  stub(SandboxFileModel, "updateOne", async (query: any, update: any) => { diskDocs.set(query.path, update.$set.content); });
  stub(SandboxFileModel, "deleteOne", async (query: any) => { diskDocs.delete(query.path); });

  ensureProjectDir(id);
  writeFile(id, "a.js", "before");
  const app = express();
  app.use(express.json());
  registerSandboxReviewRoutes(app, async (req, res) => {
    if (req.headers["x-test-user"] !== ownerId) { res.status(403).json({ error: "forbidden" }); return null; }
    return { user: { _id: ownerId }, project: { ...project } };
  }, async () => ({
    summary: "اقتراح تجريبي", patches: [{ path: "a.js", content: "after" }],
    commands: ["npm test"], config: { buildCmd: "npm run build" },
  }));
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const base = `http://127.0.0.1:${address.port}/api/sandbox/projects/${id}/ai/v2`;
  const request = async (route: string, method = "GET", body?: any, user = ownerId) => {
    const response = await fetch(`${base}${route}`, {
      method, headers: { "content-type": "application/json", "x-test-user": user },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() as any };
  };
  try {
    assert.equal((await request("/changes")).status, 404);
    flags.override(FeatureFlag.QIROX_BUILD_REVIEW_V2, true);
    assert.equal((await request("/changes", "GET", undefined, "outsider")).status, 403);
    const plan = await request("/propose", "POST", { prompt: "plan", mode: "plan" });
    assert.equal(plan.status, 201);
    assert.equal(plan.body.change.files.length, 0);
    assert.deepEqual(plan.body.change.config, {});
    assert.equal(readFile(id, "a.js"), "before");
    const proposal = await request("/propose", "POST", { prompt: "edit" });
    assert.equal(proposal.status, 201);
    assert.equal(readFile(id, "a.js"), "before");
    const changeId = proposal.body.change.id;
    assert.equal((await request(`/changes/${changeId}/apply`, "POST")).status, 200);
    assert.equal(readFile(id, "a.js"), "after");
    assert.equal(diskDocs.get("a.js"), "after");
    assert.equal(project.buildCmd, "npm run build");
    assert.equal((await request(`/changes/${changeId}/apply`, "POST")).status, 409);
    writeFile(id, "a.js", "manual");
    assert.equal((await request(`/changes/${changeId}/rollback`, "POST")).status, 409);
    assert.equal(readFile(id, "a.js"), "manual");
    writeFile(id, "a.js", "after");
    assert.equal((await request(`/changes/${changeId}/rollback`, "POST")).status, 200);
    assert.equal(readFile(id, "a.js"), "before");
    assert.equal(project.buildCmd, "");
    assert.equal((await request(`/changes/${plan.body.change.id}/discard`, "POST")).status, 200);
    assert.equal((await request(`/changes/${plan.body.change.id}/apply`, "POST")).status, 409);
    assert.equal((await request(`/changes/${new mongoose.Types.ObjectId()}/apply`, "POST")).status, 404);
    assert.equal((await request("/changes/not-id/apply", "POST")).status, 400);
    assert.equal((await request("/propose", "POST", { prompt: "" })).status, 400);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    originals.reverse().forEach((restore) => restore());
    deleteProjectDir(id);
  }
});
