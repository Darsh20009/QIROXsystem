import assert from "node:assert/strict";
import test from "node:test";
import { buildAiConfig, validateAiConfig } from "./ai";

test("local AI remains the default without an external credential", () => {
  const config = buildAiConfig({});
  assert.equal(config.provider, "local");
  assert.equal(config.enabled, true);
  assert.equal(config.openai.apiKey, "");
  assert.equal(validateAiConfig(config).valid, true);
});

test("missing credentials disable only explicitly requested external AI", () => {
  const config = buildAiConfig({ AI_PROVIDER: "external" });
  const result = validateAiConfig(config);
  assert.equal(config.provider, "disabled");
  assert.equal(config.enabled, false);
  assert.equal(result.valid, true);
  assert.deepEqual(result.issues.map(issue => issue.severity), ["info"]);
});

test("external AI uses configured model values without changing local defaults", () => {
  const config = buildAiConfig({
    AI_PROVIDER: "external",
    OPENAI_API_KEY: "test-only-key",
    OPENAI_MODEL: "test-model",
  });
  assert.equal(config.provider, "openai");
  assert.equal(config.enabled, true);
  assert.equal(config.openai.model, "test-model");
  assert.equal(config.openai.visionModel, "test-model");
});
