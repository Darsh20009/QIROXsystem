import { ChildProcess } from "child_process";
import path from "path";
import net from "node:net";
import { getProjectDir } from "./sandbox-fs";
import { pushToUser, broadcastSandboxLog } from "./ws";
import { createSandboxEnvironment } from "./sandbox-env";

const ALLOWED_COMMANDS = [
  "node", "npm", "npx", "python", "python3", "pip", "pip3",
  "serve", "vite", "next", "nuxt", "tsx", "ts-node",
  "git", "pwd", "ls", "find", "grep", "head", "tail", "cat",
];

export function sanitizeCommand(cmd: string): string {
  const dangerous = /[;&|`(){}!><\n\r]/;
  if (dangerous.test(cmd)) {
    throw new Error("أمر غير آمن — يحتوي رموز ممنوعة");
  }
  const parts = cmd.trim().split(/\s+/);
  const baseCmd = path.basename(parts[0]);
  if (!ALLOWED_COMMANDS.includes(baseCmd) || parts[0] !== baseCmd || !cmd.trim()) {
    throw new Error(`أمر غير مسموح: ${baseCmd}`);
  }
  return cmd.trim();
}

const MAX_LOG_LINES = 500;

interface LogEntry {
  stream: "stdout" | "stderr";
  text: string;
  ts: number;
}

interface RunningProcess {
  process: ChildProcess;
  projectId: string;
  ownerId: string;
  port: number;
  startedAt: number;
  logs: LogEntry[];
  maxRuntimeTimer?: NodeJS.Timeout;
}

const runningProcesses = new Map<string, RunningProcess>();
const processLogHistory = new Map<string, LogEntry[]>();
const PORT_MIN = 6100;
const PORT_MAX = 6999;
const usedPorts = new Set<number>();
const MAX_LOG_CHUNK_BYTES = 16_000;
const DEFAULT_COMMAND_TIMEOUT_MS = 120_000;
const PROCESS_MAX_RUNTIME_MS = positiveInteger(
  process.env.QIROX_SANDBOX_PROCESS_MAX_RUNTIME_MS,
  4 * 60 * 60 * 1000,
  60_000,
  24 * 60 * 60 * 1000,
);
const SANDBOX_LIMITS = {
  cpuSeconds: positiveInteger(process.env.QIROX_SANDBOX_CPU_SECONDS, 3_600, 60, 86_400),
  addressSpaceBytes: positiveInteger(process.env.QIROX_SANDBOX_MEMORY_MB, 4_096, 512, 16_384) * 1024 * 1024,
  fileSizeBytes: positiveInteger(process.env.QIROX_SANDBOX_MAX_FILE_MB, 100, 1, 2_048) * 1024 * 1024,
  openFiles: positiveInteger(process.env.QIROX_SANDBOX_MAX_OPEN_FILES, 512, 64, 4_096),
  tempSize: "128m",
};

function positiveInteger(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = Number(raw);
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

function terminateProcess(child: ChildProcess, signal: NodeJS.Signals = "SIGTERM"): void {
  const pid = child.pid;
  if (pid && Number.isInteger(pid) && pid > 0) {
    try { process.kill(-pid, signal); } catch {}
  }
  try { child.kill(signal); } catch {}
}

export function spawnSandboxCommand(
  projectId: string,
  command: string,
  env: Record<string, string>,
  options: { detached?: boolean } = {},
): ChildProcess {
  sanitizeCommand(command);
  // Command allowlists and a stripped environment are not a security boundary.
  // Never fall back to running customer code under QIROX's OS identity. A
  // separate execution service with enforced tenant/network/resource limits
  // must be connected before this entry point can return a child process.
  throw new SandboxExecutionUnavailableError();
}

export class SandboxExecutionUnavailableError extends Error {
  readonly status = 503;
  constructor() {
    super("التشغيل والبناء متوقفان بأمان: لم تُربط خدمة تشغيل معزولة بعد. يمكنك تحرير الملفات ومراجعة تغييرات الذكاء الاصطناعي وحفظها.");
  }
}

export function getSandboxExecutionAvailability() {
  return {
    available: false,
    code: "ISOLATED_RUNNER_REQUIRED",
    message: new SandboxExecutionUnavailableError().message,
    limitsEnforced: false,
  };
}

export function getSandboxExecutionLimits() {
  return {
    cpuSeconds: SANDBOX_LIMITS.cpuSeconds,
    addressSpaceBytes: SANDBOX_LIMITS.addressSpaceBytes,
    fileSizeBytes: SANDBOX_LIMITS.fileSizeBytes,
    openFiles: SANDBOX_LIMITS.openFiles,
    tempSize: SANDBOX_LIMITS.tempSize,
    processMaxRuntimeMs: PROCESS_MAX_RUNTIME_MS,
  };
}

export function runSandboxCommand(
  projectId: string,
  command: string,
  env: Record<string, string>,
  options: { timeoutMs?: number; onOutput?: (stream: "stdout" | "stderr", text: string) => void } = {},
): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    let output = "";
    let settled = false;
    try {
      child = spawnSandboxCommand(projectId, command, env);
    } catch (error: any) {
      resolve({ ok: false, output: error.message || String(error) });
      return;
    }
    const append = (stream: "stdout" | "stderr", chunk: Buffer) => {
      const text = chunk.toString();
      output = `${output}${text}`.slice(-24_000);
      options.onOutput?.(stream, text);
    };
    const finish = (ok: boolean, suffix = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      output = `${output}${suffix}`.slice(-24_000);
      resolve({ ok, output });
    };
    const timeout = setTimeout(() => {
      terminateProcess(child);
      setTimeout(() => terminateProcess(child, "SIGKILL"), 5_000).unref();
      finish(false, "\n⏱ انتهت مهلة الأمر");
    }, options.timeoutMs || DEFAULT_COMMAND_TIMEOUT_MS);
    timeout.unref();
    child.stdout?.on("data", (chunk: Buffer) => append("stdout", chunk));
    child.stderr?.on("data", (chunk: Buffer) => append("stderr", chunk));
    child.on("error", (error) => finish(false, `\n${error.message}`));
    child.on("close", (code) => finish(code === 0, `\nانتهى الأمر (كود: ${code ?? "unknown"})`));
  });
}

function allocatePort(): number {
  for (let p = PORT_MIN; p <= PORT_MAX; p++) {
    if (!usedPorts.has(p)) {
      usedPorts.add(p);
      return p;
    }
  }
  throw new Error("No available ports");
}

function releasePort(port: number): void {
  usedPorts.delete(port);
}

function broadcastLog(ownerId: string, projectId: string, stream: "stdout" | "stderr", text: string): void {
  const boundedText = Buffer.byteLength(text, "utf8") > MAX_LOG_CHUNK_BYTES
    ? `${Buffer.from(text).subarray(-MAX_LOG_CHUNK_BYTES).toString("utf8")}\n[تم اختصار السجل]`
    : text;
  const entry: LogEntry = { stream, text: boundedText, ts: Date.now() };
  const history = processLogHistory.get(projectId) || [];
  history.push(entry);
  if (history.length > MAX_LOG_LINES) history.splice(0, history.length - MAX_LOG_LINES);
  processLogHistory.set(projectId, history);

  const proc = runningProcesses.get(projectId);
  if (proc) {
    proc.logs.push(entry);
    if (proc.logs.length > MAX_LOG_LINES) proc.logs.splice(0, proc.logs.length - MAX_LOG_LINES);
  }
  broadcastSandboxLog(projectId, stream, boundedText);
  pushToUser(ownerId, {
    type: "sandbox-log",
    projectId,
    stream,
    text: boundedText,
    ts: entry.ts,
  });
}

export function recordSandboxLog(
  ownerId: string,
  projectId: string,
  stream: "stdout" | "stderr",
  text: string,
): void {
  broadcastLog(ownerId, projectId, stream, text);
}

export async function startProcess(
  projectId: string,
  ownerId: string,
  opts: { startCmd: string; installCmd?: string; env?: Record<string, string>; runtime?: string }
): Promise<{ port: number; pid: number }> {
  // Check before stopping an existing process or reserving resources.
  if (!getSandboxExecutionAvailability().available) throw new SandboxExecutionUnavailableError();
  if (runningProcesses.has(projectId)) {
    await stopProcess(projectId);
  }

  const cwd = getProjectDir(projectId);
  const port = allocatePort();

  const envVars = createSandboxEnvironment(projectId, opts.env || {}, {
    PORT: String(port),
    NODE_ENV: "development",
  });

  if (opts.installCmd) {
    // SEC-CRIT-002: installCmd is user-settable via the project settings API
    // (PATCH /api/sandbox/projects/:id) and previously reached spawn(..., {shell:true})
    // unsanitized. Route it through the same allowlist/metacharacter check as
    // startCmd/buildCmd before it ever touches a shell.
    let sanitizedInstallCmd: string;
    try { sanitizedInstallCmd = sanitizeCommand(opts.installCmd); }
    catch (err: any) {
      broadcastLog(ownerId, projectId, "stderr", `❌ أمر التثبيت غير آمن: ${err.message}\n`);
      releasePort(port);
      throw err;
    }
    broadcastLog(ownerId, projectId, "stdout", `⏳ تثبيت التبعيات: ${sanitizedInstallCmd}\n`);
    try {
      const result = await runSandboxCommand(projectId, sanitizedInstallCmd, envVars, {
        onOutput: (stream, text) => broadcastLog(ownerId, projectId, stream, text),
      });
      if (!result.ok) throw new Error(result.output || "فشل التثبيت");
      broadcastLog(ownerId, projectId, "stdout", "✅ تم التثبيت بنجاح\n");
    } catch (err: any) {
      broadcastLog(ownerId, projectId, "stderr", `❌ فشل التثبيت: ${err.message}\n`);
      releasePort(port);
      throw err;
    }
  }

  const sanitizedCmd = sanitizeCommand(opts.startCmd);
  broadcastLog(ownerId, projectId, "stdout", `🚀 بدء التشغيل: ${sanitizedCmd} (منفذ ${port})\n`);

  const child = spawnSandboxCommand(projectId, sanitizedCmd, envVars);

  child.stdout?.on("data", (data: Buffer) => {
    broadcastLog(ownerId, projectId, "stdout", data.toString());
  });

  child.stderr?.on("data", (data: Buffer) => {
    broadcastLog(ownerId, projectId, "stderr", data.toString());
  });

  child.on("exit", (code) => {
    broadcastLog(ownerId, projectId, "stdout", `\n⏹ العملية توقفت (كود: ${code})\n`);
    const entry = runningProcesses.get(projectId);
    if (entry?.process === child && entry.maxRuntimeTimer) clearTimeout(entry.maxRuntimeTimer);
    if (entry?.process === child) runningProcesses.delete(projectId);
    releasePort(port);
    pushToUser(ownerId, { type: "sandbox-status", projectId, status: "stopped" });
  });

  child.on("error", (err) => {
    broadcastLog(ownerId, projectId, "stderr", `❌ خطأ: ${err.message}\n`);
    const entry = runningProcesses.get(projectId);
    if (entry?.process === child && entry.maxRuntimeTimer) clearTimeout(entry.maxRuntimeTimer);
    if (entry?.process === child) runningProcesses.delete(projectId);
    releasePort(port);
    pushToUser(ownerId, { type: "sandbox-status", projectId, status: "error" });
  });

  runningProcesses.set(projectId, {
    process: child,
    projectId,
    ownerId,
    port,
    startedAt: Date.now(),
    logs: [],
    maxRuntimeTimer: setTimeout(() => {
      broadcastLog(ownerId, projectId, "stderr", "⏱ انتهت مدة التشغيل القصوى للمشروع؛ أوقف النظام لحماية الموارد.\n");
      void stopProcess(projectId);
    }, PROCESS_MAX_RUNTIME_MS),
  });
  runningProcesses.get(projectId)?.maxRuntimeTimer?.unref();

  const deadline = Date.now() + 60000;
  while (Date.now() < deadline && runningProcesses.get(projectId)?.process === child) {
    const ready = await new Promise<boolean>(resolve => {
      const socket = net.createConnection({ host: "127.0.0.1", port });
      socket.setTimeout(500);
      socket.once("connect", () => { socket.destroy(); resolve(true); });
      socket.once("error", () => { socket.destroy(); resolve(false); });
      socket.once("timeout", () => { socket.destroy(); resolve(false); });
    });
    if (ready) return { port, pid: child.pid || 0 };
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  await stopProcess(projectId);
  throw new Error("لم يفتح النظام منفذ التشغيل؛ راجع سجل التشغيل لمعرفة السبب");
}

export async function stopProcess(projectId: string): Promise<void> {
  const entry = runningProcesses.get(projectId);
  if (!entry) return;
  if (entry.maxRuntimeTimer) clearTimeout(entry.maxRuntimeTimer);
  try {
    const pid = entry.process.pid;
    terminateProcess(entry.process, "SIGTERM");
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => {
        terminateProcess(entry.process, "SIGKILL");
        if (pid && Number.isInteger(pid) && pid > 0) {
          try { process.kill(-pid, "SIGKILL"); } catch {}
        }
        resolve();
      }, 5000);
      entry.process.on("exit", () => { clearTimeout(timeout); resolve(); });
    });
  } catch {}
  releasePort(entry.port);
  runningProcesses.delete(projectId);
}

export function getProcessInfo(projectId: string): { port: number; pid: number; startedAt: number; logs: LogEntry[] } | null {
  const entry = runningProcesses.get(projectId);
  if (!entry) return null;
  return { port: entry.port, pid: entry.process.pid || 0, startedAt: entry.startedAt, logs: entry.logs };
}

export function getProcessLogs(projectId: string): LogEntry[] {
  return (processLogHistory.get(projectId) || runningProcesses.get(projectId)?.logs || []).slice(-MAX_LOG_LINES);
}

export function isRunning(projectId: string): boolean {
  return runningProcesses.has(projectId);
}

export function getAllRunning(): { projectId: string; ownerId: string; port: number; startedAt: number }[] {
  return [...runningProcesses.values()].map(e => ({
    projectId: e.projectId,
    ownerId: e.ownerId,
    port: e.port,
    startedAt: e.startedAt,
  }));
}

export async function stopAllProcesses(): Promise<void> {
  const ids = [...runningProcesses.keys()];
  await Promise.all(ids.map(id => stopProcess(id)));
}
