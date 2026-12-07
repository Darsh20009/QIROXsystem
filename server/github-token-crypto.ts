import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

const PREFIX = "qirox-github-token:v1:";
const KEY_SALT = "qirox-github-oauth-tokens-v1";

function encryptionKey(): Buffer {
  const secret = process.env.SANDBOX_ENC_KEY || process.env.SESSION_SECRET;
  if (!secret) throw new Error("GitHub token encryption requires SANDBOX_ENC_KEY or SESSION_SECRET");
  return scryptSync(secret, KEY_SALT, 32);
}

export function isEncryptedGitHubToken(value: unknown): boolean {
  return typeof value === "string" && value.startsWith(PREFIX);
}

export function encryptGitHubToken(value: string): string {
  if (!value || isEncryptedGitHubToken(value)) return value;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `${PREFIX}${Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64")}`;
}

export function decryptGitHubToken(value: unknown): string {
  if (typeof value !== "string" || !value) return "";
  if (!isEncryptedGitHubToken(value)) return value;
  const payload = Buffer.from(value.slice(PREFIX.length), "base64");
  if (payload.length < 29) throw new Error("Invalid encrypted GitHub token");
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const encrypted = payload.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}
