import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import express from "express";
import mongoose from "mongoose";
import { registerSandboxRoutes } from "./sandbox-routes";
import { SandboxProjectModel } from "./models/sandbox";
import { container, TOKENS, FeatureFlagEngine } from "./infrastructure";

test("sandbox execution APIs fail closed and keep actual project authorization", async () => {
  const owner = new mongoose.Types.ObjectId().toString();
  const id = new mongoose.Types.ObjectId().toString();
  const find = SandboxProjectModel.findById;
  SandboxProjectModel.findById = (async () => ({
    _id: id, ownerId: owner, sourceProjectId: null, startCmd: "node index.js",
  })) as any;
  container.register(TOKENS.FeatureFlags, new FeatureFlagEngine({}));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).isAuthenticated = () => Boolean(req.headers["x-test-user"]);
    (req as any).user = req.headers["x-test-user"]
      ? { _id: req.headers["x-test-user"], role: "employee" } : undefined;
    next();
  });
  registerSandboxRoutes(app);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  async function call(route: string, user = owner, method = "POST") {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (user) headers["x-test-user"] = user;
    const result = await fetch(`http://127.0.0.1:${port}${route}`, {
      method, headers, body: method === "POST" ? JSON.stringify({ command: "node index.js" }) : undefined,
    });
    return { status: result.status, body: await result.json() as any };
  }
  try {
    for (const action of ["start", "restart", "command", "build", "preflight"]) {
      const route = `/api/sandbox/projects/${id}/${action}`;
      assert.equal((await call(route, "")).status, 401);
      assert.equal((await call(route, new mongoose.Types.ObjectId().toString())).status, 403);
      const authorized = await call(route);
      assert.equal(authorized.status, 503);
      assert.ok([
        "ISOLATED_RUNNER_REQUIRED",
        "E2B_TRIAL_APPROVAL_REQUIRED",
      ].includes(authorized.body.execution.code));
    }
    assert.equal((await call(`/api/sandbox/${id}/ai/agent`)).status, 503);
    assert.equal((await call(`/api/sandbox/${id}/ai/generate`)).status, 409);
    const execution = await call(`/api/sandbox/projects/${id}/execution`, owner, "GET");
    assert.equal(execution.status, 200);
    assert.equal(execution.body.limitsEnforced, false);
    assert.equal((await call("/api/sandbox/projects/invalid/start")).status, 400);
  } finally {
    SandboxProjectModel.findById = find;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
