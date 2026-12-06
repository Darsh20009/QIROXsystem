import test from "node:test";
import assert from "node:assert/strict";
import { decryptGitHubToken, encryptGitHubToken, isEncryptedGitHubToken } from "./github-token-crypto";

test("GitHub OAuth tokens are encrypted at rest and legacy plaintext remains readable", () => {
  const previousKey = process.env.SANDBOX_ENC_KEY;
  const previousSessionSecret = process.env.SESSION_SECRET;
  process.env.SANDBOX_ENC_KEY = "test-only-github-encryption-key";
  process.env.SESSION_SECRET = "test-only-session-secret";
  try {
    const encrypted = encryptGitHubToken("gho_test-token-value");
    assert.equal(isEncryptedGitHubToken(encrypted), true);
    assert.notEqual(encrypted, "gho_test-token-value");
    assert.equal(decryptGitHubToken(encrypted), "gho_test-token-value");
    assert.equal(decryptGitHubToken("legacy-plaintext-token"), "legacy-plaintext-token");
  } finally {
    if (previousKey === undefined) delete process.env.SANDBOX_ENC_KEY;
    else process.env.SANDBOX_ENC_KEY = previousKey;
    if (previousSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previousSessionSecret;
  }
});

