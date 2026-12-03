import fs from "node:fs";
import path from "node:path";
import { safePath } from "./sandbox-fs";

// Initial verification profile. Increasing these is a separate cost decision.
export const E2B_TRIAL = Object.freeze({
  timeoutMs: 120_000,
  commandTimeoutMs: 60_000,
  port: 3000,
  maxCpuCount: 2,
  maxMemoryMB: 512,
  maxFiles: 1000,
  maxUploadBytes: 20 * 1024 * 1024,
  maxFileBytes: 2 * 1024 * 1024,
  maxOutputBytes: 256 * 1024,
  cwd: "/home/user/project",
});

export class RemoteExecutionError extends Error {
  constructor(message: string, public readonly status = 409) { super(message); }
}

export interface UploadFile { path: string; data: Buffer }

export function collectRuntimeFiles(projectId: string): UploadFile[] {
  const files: UploadFile[] = [];
  let total = 0;
  const excluded = new Set(["node_modules", "dist", "build", "__pycache__", "coverage", "vendor"]);
  function walk(relative: string, depth: number) {
    if (depth > 24) throw new RemoteExecutionError("مجلدات المشروع أعمق من الحد المسموح.", 413);
    for (const entry of fs.readdirSync(safePath(projectId, relative), { withFileTypes: true })) {
      // Do not upload Git history, .env, package credentials, keys, or runtime
      // homes. All secrets travel only as explicitly scoped command variables.
      if (entry.name.startsWith(".") || excluded.has(entry.name)) continue;
      if (/(^|[-_.])(credentials|secrets?)([-_.]|$)|\.(pem|key|p12|pfx)$/i.test(entry.name)) continue;
      if (entry.isSymbolicLink()) throw new RemoteExecutionError("أزل الروابط الرمزية قبل التشغيل.", 400);
      const rel = relative ? `${relative}/${entry.name}` : entry.name;
      const absolute = safePath(projectId, rel);
      if (entry.isDirectory()) { walk(rel, depth + 1); continue; }
      const stat = fs.lstatSync(absolute);
      if (!stat.isFile()) throw new RemoteExecutionError("نوع ملف غير مدعوم للتشغيل.", 400);
      if (stat.size > E2B_TRIAL.maxFileBytes || files.length >= E2B_TRIAL.maxFiles) {
        throw new RemoteExecutionError("ملفات المشروع تتجاوز حدود التشغيل التجريبي.", 413);
      }
      // Check the actual buffer too, in case a save races the stat.
      const data = fs.readFileSync(absolute);
      total += data.byteLength;
      if (data.byteLength > E2B_TRIAL.maxFileBytes || total > E2B_TRIAL.maxUploadBytes) {
        throw new RemoteExecutionError("حجم المشروع يتجاوز حد الرفع التجريبي.", 413);
      }
      files.push({ path: path.posix.join(E2B_TRIAL.cwd, rel), data });
    }
  }
  walk("", 0);
  if (!files.length) throw new RemoteExecutionError("أضف ملفات المشروع قبل تشغيله.", 400);
  return files;
}

export function remoteProjectEnvironment(variables: Record<string, string> = {}) {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(variables)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key)
      || /^(PATH|HOME|TMP|TEMP|TMPDIR|ENV|BASH_ENV|IFS|SHELLOPTS|CDPATH|NODE_OPTIONS|NODE_PATH)$/i.test(key)
      || /^(LD_|DYLD_|NPM_CONFIG_|GIT_CONFIG_|E2B_)/i.test(key)) continue;
    if (String(value).length > 8192) throw new RemoteExecutionError("إحدى قيم إعدادات المشروع أكبر من حد التشغيل التجريبي.", 400);
    result[key] = String(value);
  }
  return { ...result, PORT: String(E2B_TRIAL.port), NODE_ENV: "development", CI: "true" };
}

/** Exact-value redaction across chunk boundaries; never log raw SDK errors. */
export function createOutputRedactor(secrets: string[], emit: (text: string) => void) {
  const values = [...new Set(secrets.filter(value => value.length >= 4))].sort((a, b) => b.length - a.length);
  const keep = Math.max(1, ...values.map(value => value.length));
  let pending = "";
  function drain(final: boolean) {
    let end = final ? pending.length : Math.max(0, pending.length - keep);
    // Never split a matching secret between the emitted prefix and tail.
    for (const secret of values) {
      let pos = pending.indexOf(secret);
      while (pos !== -1) {
        if (pos < end && pos + secret.length > end) end = pos;
        pos = pending.indexOf(secret, pos + 1);
      }
    }
    let prefix = pending.slice(0, end);
    pending = pending.slice(end);
    for (const secret of values) prefix = prefix.split(secret).join("[REDACTED]");
    if (prefix) emit(prefix);
  }
  return {
    push(text: string) { pending += text; drain(false); },
    flush() { drain(true); },
  };
}
