import crypto from "node:crypto";
import fs from "node:fs";
import { deleteFile, readFile, safePath, writeFile } from "./sandbox-fs";
import { validateAgentCommand, validateConfig, validatePatch, type SandboxAgentProposal } from "./sandbox-agent";

export class SandboxChangeError extends Error {
  constructor(message: string, public readonly status = 409) { super(message); }
}

export interface ChangeFile {
  path: string;
  beforeExists: boolean;
  beforeContent: string;
  proposedContent: string;
  beforeHash: string;
  appliedHash: string;
}

const activeChanges = new Set<string>();
export async function withSandboxChangeLock<T>(projectId: string, work: () => Promise<T>): Promise<T> {
  if (activeChanges.has(projectId)) throw new SandboxChangeError("توجد عملية تعديل للمشروع؛ انتظر اكتمالها ثم أعد المحاولة.");
  activeChanges.add(projectId);
  try { return await work(); }
  finally { activeChanges.delete(projectId); }
}
export function assertSandboxNotChanging(projectId: string) {
  if (activeChanges.has(projectId)) throw new SandboxChangeError("تجري مراجعة ملفات المشروع؛ أعد المحاولة بعد اكتمالها.");
}

export const contentHash = (content: string) => crypto.createHash("sha256").update(content).digest("hex");

function currentFile(projectId: string, filePath: string): { exists: boolean; content: string } {
  const absolute = safePath(projectId, filePath);
  if (!fs.existsSync(absolute)) return { exists: false, content: "" };
  const stat = fs.lstatSync(absolute);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new SandboxChangeError(`الملف ليس ملفاً عادياً: ${filePath}`);
  if (stat.size > 450_000) throw new SandboxChangeError(`الملف أكبر من حد المراجعة: ${filePath}`, 413);
  return { exists: true, content: readFile(projectId, filePath) };
}

export function prepareChangeFiles(projectId: string, proposal: SandboxAgentProposal): ChangeFile[] {
  if (proposal.patches.length > 32) throw new SandboxChangeError("عدد الملفات يتجاوز حد المراجعة.", 413);
  let bytes = 0;
  const paths = new Set<string>();
  const files: ChangeFile[] = [];
  for (const raw of proposal.patches) {
    const patch = validatePatch(raw);
    if (paths.has(patch.path)) throw new SandboxChangeError("تكرر مسار ملف في الاقتراح.", 400);
    paths.add(patch.path);
    const before = currentFile(projectId, patch.path);
    bytes += Buffer.byteLength(before.content) + Buffer.byteLength(patch.content);
    if (bytes > 2_000_000) throw new SandboxChangeError("التغييرات أكبر من حد المراجعة؛ قسّم الطلب.", 413);
    if (before.exists && before.content === patch.content) continue;
    files.push({
      path: patch.path, beforeExists: before.exists, beforeContent: before.content,
      proposedContent: patch.content, beforeHash: contentHash(before.content), appliedHash: contentHash(patch.content),
    });
  }
  // Reject a/file and a in the same proposal before making any writes.
  for (const path of paths) for (const other of paths) {
    if (path !== other && path.startsWith(`${other}/`)) throw new SandboxChangeError("مسارات الملفات متعارضة.", 400);
  }
  return files;
}

export function assertChangeFilesMatch(projectId: string, files: ChangeFile[], rollback = false) {
  for (const file of files) {
    validatePatch({ path: file.path, content: file.proposedContent });
    const current = currentFile(projectId, file.path);
    const expectedExists = rollback ? true : file.beforeExists;
    const expectedHash = rollback ? file.appliedHash : file.beforeHash;
    if (current.exists !== expectedExists || contentHash(current.content) !== expectedHash) {
      throw new SandboxChangeError(`تغير الملف ${file.path} منذ إعداد الاقتراح. لم يتم استبدال تعديلاتك؛ أنشئ اقتراحاً جديداً.`);
    }
  }
}

export function writeChangeFiles(projectId: string, files: ChangeFile[], rollback = false) {
  assertChangeFilesMatch(projectId, files, rollback);
  const written: ChangeFile[] = [];
  try {
    for (const file of files) {
      if (rollback && !file.beforeExists) deleteFile(projectId, file.path);
      else writeFile(projectId, file.path, rollback ? file.beforeContent : file.proposedContent);
      written.push(file);
    }
  } catch (error) {
    for (const file of written.reverse()) {
      if (rollback) writeFile(projectId, file.path, file.proposedContent);
      else if (file.beforeExists) writeFile(projectId, file.path, file.beforeContent);
      else deleteFile(projectId, file.path);
    }
    throw error;
  }
}

export function validateChangeConfig(config: any) {
  const validated = validateConfig(config) || {};
  for (const command of Object.values(validated)) {
    if (typeof command !== "string") throw new SandboxChangeError("إعدادات الاقتراح غير صالحة.", 400);
  }
  return validated;
}
export function validateChangeCommands(commands: string[]) {
  return commands.slice(0, 8).map(validateAgentCommand);
}
