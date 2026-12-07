import test from "node:test";
import assert from "node:assert/strict";
import {
  assertProviderReady,
  getDeploymentProvidersConfig,
  isHealthyDeploymentHttpStatus,
  isRealDeployment,
  normalizeProviderHealthUrl,
  normalizeRailwayRollbackCandidates,
  normalizeRenderRollbackCandidates,
  normalizeRenderServiceResponse,
  normalizeVercelRollbackCandidates,
} from "./deployment-providers";

test("normalizes the current direct Render create-service response", () => {
  const result = normalizeRenderServiceResponse({
    id: "srv_direct",
    deployId: "dep_direct",
    serviceDetails: { url: "https://direct.onrender.com" },
  });
  assert.deepEqual(result, {
    providerServiceId: "srv_direct",
    providerDeploymentId: "dep_direct",
    domain: "direct.onrender.com",
  });
});

test("normalizes the legacy wrapped Render create-service response", () => {
  const result = normalizeRenderServiceResponse({
    deployId: "dep_wrapped",
    service: {
      id: "srv_wrapped",
      serviceDetails: { url: "https://wrapped.onrender.com" },
    },
  });
  assert.deepEqual(result, {
    providerServiceId: "srv_wrapped",
    providerDeploymentId: "dep_wrapped",
    domain: "wrapped.onrender.com",
  });
});

test("rejects a Render response without a resource identifier", () => {
  assert.throws(() => normalizeRenderServiceResponse({ serviceDetails: {} }), /معرف الخدمة/);
});

test("simulation stays available but is explicitly separate from configured real providers", () => {
  const keys = [
    "VERCEL_TOKEN", "VERCEL_API_TOKEN", "RAILWAY_API_TOKEN", "RENDER_API_KEY",
    "FEATURE_DEPLOYMENT_PROVIDERS", "RAILWAY_CAPACITY_GB", "RAILWAY_USAGE_GB",
    "RENDER_CAPACITY_GB", "RENDER_USAGE_GB",
  ];
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  process.env.FEATURE_DEPLOYMENT_PROVIDERS = "false";
  try {
    const providers = getDeploymentProvidersConfig();
    const simulation = providers.find((item) => item.id === "simulation");
    assert.equal(simulation?.configured, true);
    assert.equal(simulation?.deployable, true);
    assert.match(simulation?.description || "", /لا ينشئ خدمة خارجية/);
    assert.throws(() => assertProviderReady("vercel"), /غير متصل/);
    assert.throws(() => assertProviderReady("railway"), /إيقاف موفري النشر/);
    assert.doesNotThrow(() => assertProviderReady("simulation"));
    assert.equal(isRealDeployment({ provider: "simulation", isSimulated: true }), false);
    assert.equal(isRealDeployment({ provider: "vercel", isSimulated: false }), true);
    assert.equal(isRealDeployment({ provider: "vercel", isSimulated: true }), false);
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("Railway and Render require explicit enablement and verified available capacity", () => {
  const keys = [
    "FEATURE_DEPLOYMENT_PROVIDERS", "RAILWAY_API_TOKEN", "RAILWAY_CAPACITY_GB", "RAILWAY_USAGE_GB",
    "RENDER_API_KEY", "RENDER_CAPACITY_GB", "RENDER_USAGE_GB",
  ];
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  try {
    process.env.FEATURE_DEPLOYMENT_PROVIDERS = "true";
    process.env.RAILWAY_API_TOKEN = "test-token";
    process.env.RAILWAY_CAPACITY_GB = "10";
    process.env.RAILWAY_USAGE_GB = "4";
    delete process.env.RENDER_API_KEY;
    delete process.env.RENDER_CAPACITY_GB;
    delete process.env.RENDER_USAGE_GB;

    let railway = getDeploymentProvidersConfig().find((item) => item.id === "railway");
    assert.equal(railway?.deployable, true);
    assert.doesNotThrow(() => assertProviderReady("railway"));

    process.env.RAILWAY_USAGE_GB = "10";
    railway = getDeploymentProvidersConfig().find((item) => item.id === "railway");
    assert.equal(railway?.deployable, false);
    assert.throws(() => assertProviderReady("railway"), /تجاوز/);

    process.env.RAILWAY_USAGE_GB = "2";
    delete process.env.RAILWAY_CAPACITY_GB;
    railway = getDeploymentProvidersConfig().find((item) => item.id === "railway");
    assert.equal(railway?.deployable, false);
    assert.throws(() => assertProviderReady("railway"), /سعة مؤكدة/);
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("Vercel rollback candidates include only ready production deployments other than the active one", () => {
  const candidates = normalizeVercelRollbackCandidates([
    { uid: "dep_active", target: "production", readyState: "READY", createdAt: 1 },
    { uid: "dep_old", target: "production", readyState: "READY", createdAt: 2, url: "old.example.com", meta: { githubCommitMessage: "Stable release" } },
    { uid: "dep_preview", target: "preview", readyState: "READY", createdAt: 3 },
    { uid: "dep_failed", target: "production", readyState: "ERROR", createdAt: 4 },
  ], "dep_active");

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].id, "dep_old");
  assert.equal(candidates[0].commitMessage, "Stable release");
});

test("Render rollback candidates exclude the active deployment and unsuccessful builds", () => {
  const candidates = normalizeRenderRollbackCandidates([
    { id: "dep_active", status: "live", createdAt: "2026-12-01T10:00:00Z" },
    { id: "dep_previous", status: "deactivated", finishedAt: "2026-11-30T10:00:00Z", commit: { message: "Known good" } },
    { id: "dep_failed", status: "build_failed", createdAt: "2026-11-29T10:00:00Z" },
  ], "dep_active");

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].id, "dep_previous");
  assert.equal(candidates[0].commitMessage, "Known good");
});

test("Railway rollback candidates require provider rollback eligibility", () => {
  const candidates = normalizeRailwayRollbackCandidates([
    { id: "dep_active", status: "SUCCESS", canRollback: true, createdAt: "2026-12-01T10:00:00Z" },
    { id: "dep_previous", status: "SUCCESS", canRollback: true, createdAt: "2026-11-30T10:00:00Z", meta: { commitMessage: "Known good" } },
    { id: "dep_not_eligible", status: "SUCCESS", canRollback: false, createdAt: "2026-11-29T10:00:00Z" },
    { id: "dep_failed", status: "FAILED", canRollback: true, createdAt: "2026-11-28T10:00:00Z" },
  ], "dep_active");

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].id, "dep_previous");
  assert.equal(candidates[0].commitMessage, "Known good");
});

test("post-deploy health checks accept only HTTPS provider-hosted URLs", () => {
  assert.equal(normalizeProviderHealthUrl("vercel", "project.vercel.app"), "https://project.vercel.app/");
  assert.equal(normalizeProviderHealthUrl("render", "https://service.onrender.com"), "https://service.onrender.com/");
  assert.equal(normalizeProviderHealthUrl("railway", "service.up.railway.app"), "https://service.up.railway.app/");
  assert.equal(normalizeProviderHealthUrl("simulation", "service.vercel.app"), "");
  assert.equal(normalizeProviderHealthUrl("vercel", "https://localhost:3000"), "");
  assert.equal(normalizeProviderHealthUrl("vercel", "https://vercel.app.evil.example"), "");
  assert.equal(normalizeProviderHealthUrl("render", "http://service.onrender.com"), "");
});

test("post-deploy checks treat redirects as responsive but reject errors", () => {
  assert.equal(isHealthyDeploymentHttpStatus(200), true);
  assert.equal(isHealthyDeploymentHttpStatus(302), true);
  assert.equal(isHealthyDeploymentHttpStatus(404), false);
  assert.equal(isHealthyDeploymentHttpStatus(503), false);
});