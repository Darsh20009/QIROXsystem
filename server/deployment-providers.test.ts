import test from "node:test";
import assert from "node:assert/strict";
import {
  assertProviderReady,
  getDeploymentProvidersConfig,
  isRealDeployment,
  normalizeRenderServiceResponse,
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
  const keys = ["VERCEL_TOKEN", "VERCEL_API_TOKEN", "RAILWAY_API_TOKEN", "RENDER_API_KEY"];
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  try {
    const providers = getDeploymentProvidersConfig();
    const simulation = providers.find((item) => item.id === "simulation");
    assert.equal(simulation?.configured, true);
    assert.equal(simulation?.deployable, true);
    assert.match(simulation?.description || "", /لا ينشئ خدمة خارجية/);
    assert.throws(() => assertProviderReady("vercel"), /غير متصل/);
    assert.throws(() => assertProviderReady("railway"), /غير متصل/);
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