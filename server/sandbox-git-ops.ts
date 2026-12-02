import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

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
