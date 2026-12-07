import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface VisibleProjectEntry {
  type: "file" | "directory";
  children?: VisibleProjectEntry[];
}

export function projectHasVisibleFiles(entries: VisibleProjectEntry[]): boolean {
  return entries.some((entry) =>
    entry.type === "file" || projectHasVisibleFiles(entry.children || []),
  );
}

export function getGitHubCloneUrls(value: unknown, token?: string): { publicUrl: string; cloneUrl: string } {
  let parsed: URL;
  try {
    parsed = new URL(String(value || ""));
  } catch {
    throw new Error("أدخل رابط مستودع GitHub صالحاً.");
  }

  const segments = parsed.pathname.split("/").filter(Boolean);
  if (
    parsed.protocol !== "https:"
    || parsed.hostname.toLowerCase() !== "github.com"
    || parsed.port
    || parsed.username
    || parsed.password
    || parsed.search
    || parsed.hash
    || segments.length !== 2
    || !/^[A-Za-z0-9_.-]+$/.test(segments[0])
    || !/^[A-Za-z0-9_.-]+$/.test(segments[1].replace(/\.git$/i, ""))
  ) {
    throw new Error("استخدم رابط HTTPS لمستودع github.com بصيغة المالك/المستودع.");
  }

  const publicUrl = `https://github.com/${segments[0]}/${segments[1].replace(/\.git$/i, "")}.git`;
  const authenticated = new URL(publicUrl);
  if (token) {
    authenticated.username = "x-access-token";
    authenticated.password = token;
  }
  return { publicUrl, cloneUrl: authenticated.toString() };
}

export function normalizeGitBranch(value: unknown): string {
  const branch = String(value || "main").trim();
  if (
    branch.length > 120
    || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch)
    || branch.includes("..")
    || branch.includes("//")
    || branch.endsWith("/")
    || branch.endsWith(".")
    || branch.endsWith(".lock")
  ) {
    const error = new Error("اسم فرع GitHub غير صالح.") as Error & { status?: number };
    error.status = 400;
    throw error;
  }
  return branch;
}

export function isProtectedGitBranch(value: unknown, baseBranch: unknown, defaultBranch: unknown): boolean {
  const branch = String(value || "").trim().toLowerCase();
  const protectedNames = new Set([
    String(baseBranch || "").trim().toLowerCase(),
    String(defaultBranch || "").trim().toLowerCase(),
    "main",
    "master",
  ].filter(Boolean));
  return protectedNames.has(branch);
}

const SAFE_ENV_EXAMPLES = new Set([".env.example", ".env.sample", ".env.template"]);
const PRIVATE_FILE_EXTENSIONS = new Set([".pem", ".key", ".p12", ".pfx", ".p7b", ".p7c", ".jks", ".keystore", ".mobileprovision"]);

/**
 * Return a reason when a changed path must not be committed to a customer repo.
 * Ignore rules alone are insufficient: a secret file may already be tracked.
 */
export function getUnsafeGitPathReason(value: unknown): string | null {
  const filePath = String(value || "").replace(/\\/g, "/");
  const segments = filePath.split("/");
  const basename = segments.at(-1) || "";
  if (!filePath || filePath.startsWith("/") || segments.some((part) => part === ".." || part === ".git")) {
    return "مسار ملف غير آمن";
  }
  if (
    (basename.startsWith(".env") && !SAFE_ENV_EXAMPLES.has(basename.toLowerCase()))
    || basename === ".npmrc"
    || basename === ".pypirc"
    || basename === ".netrc"
    || basename === ".git-credentials"
    || /^id_(rsa|ed25519|ecdsa|dsa)$/i.test(basename)
    || PRIVATE_FILE_EXTENSIONS.has(path.extname(basename).toLowerCase())
  ) {
    return "ملف إعدادات أو اعتماد خاص";
  }
  return null;
}

/**
 * Detect recognizable credentials without returning the matched value.
 * This is a final guard, not a replacement for GitHub secret scanning.
 */
export function findCredentialLeak(value: unknown): string | null {
  const content = String(value || "");
  const patterns: Array<[RegExp, string]> = [
    [/-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/i, "مفتاح خاص"],
    [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/, "رمز GitHub"],
    [/\bgh[pousr]_[A-Za-z0-9_]{20,}\b/, "رمز GitHub"],
    [/\bAKIA[0-9A-Z]{16}\b/, "مفتاح AWS"],
    [/\bAIza[0-9A-Za-z_-]{35}\b/, "مفتاح Google API"],
    [/\bxox[baprs]-[A-Za-z0-9-]{20,}\b/, "رمز Slack"],
    [/\bmongodb(?:\+srv)?:\/\/[^/\s:@]+:[^@\s/]+@/i, "بيانات اتصال قاعدة بيانات"],
    [/\b(?:postgres(?:ql)?|redis):\/\/[^/\s:@]+:[^@\s/]+@/i, "بيانات اتصال خدمة"],
  ];
  for (const [pattern, label] of patterns) {
    if (pattern.test(content)) return label;
  }

  const credentialAssignment = /\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|password|passwd|secret[_-]?key)\b\s*[:=]\s*["']?([A-Za-z0-9/+=_.-]{20,})/gi;
  for (const match of content.matchAll(credentialAssignment)) {
    if (!/^(?:your|example|sample|placeholder|changeme|redacted|test|dummy|xxx)/i.test(match[1])) {
      return "قيمة اعتماد محتملة";
    }
  }
  return null;
}

/**
 * Build a review diff using a temporary Git index so inspection never stages
 * files or changes the user's index.
 */
export async function getWorkspaceGitDiff(projectDir: string): Promise<string> {
  const temporaryIndex = path.join(os.tmpdir(), `qirox-git-index-${crypto.randomUUID()}`);
  try {
    const indexResult = await execFileAsync("git", ["rev-parse", "--git-path", "index"], {
      cwd: projectDir,
      encoding: "utf8",
      maxBuffer: 16 * 1024,
    });
    const reportedIndexPath = String(indexResult.stdout || "").trim();
    const indexPath = path.isAbsolute(reportedIndexPath)
      ? reportedIndexPath
      : path.resolve(projectDir, reportedIndexPath);
    await fs.copyFile(indexPath, temporaryIndex);
  } catch (error: any) {
    if (error?.code !== "ENOENT") throw error;
  }

  const env = { ...process.env, GIT_INDEX_FILE: temporaryIndex };
  const options = { cwd: projectDir, env, encoding: "utf8" as const, maxBuffer: 512 * 1024 };
  try {
    await execFileAsync("git", ["add", "--all"], options);
    const { stdout } = await execFileAsync(
      "git",
      ["diff", "--cached", "--no-ext-diff", "--no-color", "--unified=3"],
      options,
    );
    if (Buffer.byteLength(stdout, "utf8") > 200_000) {
      throw new Error("المقارنة كبيرة جدًا للعرض الآمن؛ قسّم التعديلات ثم أعد المراجعة.");
    }
    return stdout;
  } finally {
    await fs.rm(temporaryIndex, { force: true }).catch(() => {});
    await fs.rm(`${temporaryIndex}.lock`, { force: true }).catch(() => {});
  }
}

export async function replaceDirectoryFromClone(
  destination: string,
  cloneInto: (temporaryPath: string) => Promise<void>,
  afterSwap: () => Promise<void>,
  afterRollback?: () => Promise<void>,
): Promise<void> {
  const parent = path.dirname(destination);
  const suffix = crypto.randomUUID();
  const temporaryPath = path.join(parent, `.${path.basename(destination)}-import-${suffix}`);
  const backupPath = path.join(parent, `.${path.basename(destination)}-backup-${suffix}`);
  let movedOldDirectory = false;
  let movedNewDirectory = false;

  try {
    await cloneInto(temporaryPath);
    try {
      await fs.rename(destination, backupPath);
      movedOldDirectory = true;
    } catch (error: any) {
      if (error?.code !== "ENOENT") throw error;
    }

    try {
      await fs.rename(temporaryPath, destination);
    } catch (error) {
      if (movedOldDirectory) {
        await fs.rename(backupPath, destination);
        movedOldDirectory = false;
      }
      throw error;
    }
    movedNewDirectory = true;
    try {
      await afterSwap();
    } catch (error) {
      await fs.rm(destination, { recursive: true, force: true });
      movedNewDirectory = false;
      if (movedOldDirectory) {
        await fs.rename(backupPath, destination);
        movedOldDirectory = false;
      }
      await afterRollback?.();
      throw error;
    }

    if (movedOldDirectory) {
      await fs.rm(backupPath, { recursive: true, force: true });
      movedOldDirectory = false;
    }
  } finally {
    await fs.rm(temporaryPath, { recursive: true, force: true }).catch(() => {});
    if (movedNewDirectory && movedOldDirectory) {
      await fs.rm(backupPath, { recursive: true, force: true }).catch(() => {});
    } else if (movedOldDirectory && !movedNewDirectory) {
      await fs.rename(backupPath, destination).catch(() => {});
    }
  }
}

export function sanitizeGitOperationError(error: unknown, token?: string): string {
  let message = String((error as any)?.message || error || "تعذر إكمال عملية GitHub.");
  if (token) message = message.split(token).join("[محذوف]");
  return message
    .replace(/https:\/\/[^/@\s]+:[^/@\s]+@github\.com/gi, "https://github.com")
    .slice(0, 500);
}
