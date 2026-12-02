import { ChildProcess, spawn } from "child_process";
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
  const base = parts[0].replace(/^(npx|npm\s+run)\s+/, "");
  const baseCmd = path.basename(parts[0]);
  if (!ALLOWED_COMMANDS.includes(baseCmd) && !parts[0].startsWith("npm") && !parts[0].startsWith("npx")) {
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
}

const runningProcesses = new Map<string, RunningProcess>();
const processLogHistory = new Map<string, LogEntry[]>();
const PORT_MIN = 6100;
const PORT_MAX = 6999;
const usedPorts = new Set<number>();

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
  const entry: LogEntry = { stream, text, ts: Date.now() };
  const history = processLogHistory.get(projectId) || [];
  history.push(entry);
  if (history.length > MAX_LOG_LINES) history.splice(0, history.length - MAX_LOG_LINES);
  processLogHistory.set(projectId, history);

  const proc = runningProcesses.get(projectId);
  if (proc) {
    proc.logs.push(entry);
    if (proc.logs.length > MAX_LOG_LINES) proc.logs.splice(0, proc.logs.length - MAX_LOG_LINES);
  }
  broadcastSandboxLog(projectId, stream, text);
  pushToUser(ownerId, {
    type: "sandbox-log",
    projectId,
    stream,
    text,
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
    try {
      sanitizedInstallCmd = sanitizeCommand(opts.installCmd);
    } catch (err: any) {
      broadcastLog(ownerId, projectId, "stderr", `❌ أمر التثبيت غير آمن: ${err.message}\n`);
      releasePort(port);
      throw err;
    }
    broadcastLog(ownerId, projectId, "stdout", `⏳ تثبيت التبعيات: ${sanitizedInstallCmd}\n`);
    try {
      await runCommand(sanitizedInstallCmd, cwd, envVars, ownerId, projectId);
      broadcastLog(ownerId, projectId, "stdout", "✅ تم التثبيت بنجاح\n");
    } catch (err: any) {
      broadcastLog(ownerId, projectId, "stderr", `❌ فشل التثبيت: ${err.message}\n`);
      releasePort(port);
      throw err;
    }
  }

  const sanitizedCmd = sanitizeCommand(opts.startCmd);
  broadcastLog(ownerId, projectId, "stdout", `🚀 بدء التشغيل: ${sanitizedCmd} (منفذ ${port})\n`);

  const child = spawn("/bin/sh", ["-c", sanitizedCmd], {
    cwd,
    env: envVars,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });

  child.stdout?.on("data", (data: Buffer) => {
    broadcastLog(ownerId, projectId, "stdout", data.toString());
  });

  child.stderr?.on("data", (data: Buffer) => {
    broadcastLog(ownerId, projectId, "stderr", data.toString());
  });

  child.on("exit", (code) => {
    broadcastLog(ownerId, projectId, "stdout", `\n⏹ العملية توقفت (كود: ${code})\n`);
    runningProcesses.delete(projectId);
    releasePort(port);
    pushToUser(ownerId, { type: "sandbox-status", projectId, status: "stopped" });
  });

  child.on("error", (err) => {
    broadcastLog(ownerId, projectId, "stderr", `❌ خطأ: ${err.message}\n`);
    runningProcesses.delete(projectId);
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
  });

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

function runCommand(cmd: string, cwd: string, env: Record<string, string>, ownerId: string, projectId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, { cwd, env, shell: true, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout?.on("data", (d: Buffer) => broadcastLog(ownerId, projectId, "stdout", d.toString()));
    child.stderr?.on("data", (d: Buffer) => broadcastLog(ownerId, projectId, "stderr", d.toString()));
    child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`Exit code ${code}`)));
    child.on("error", reject);
    setTimeout(() => { try { child.kill(); } catch {} reject(new Error("Install timeout")); }, 120000);
  });
}

export async function stopProcess(projectId: string): Promise<void> {
  const entry = runningProcesses.get(projectId);
  if (!entry) return;
  try {
    const pid = entry.process.pid;
    // SEC-CRIT-002: Use process.kill() with a validated integer PID instead of
    // execSync('kill -- -${pid}') which has shell injection risk. Negative PID
    // sends the signal to the entire process group.
    if (pid && Number.isInteger(pid) && pid > 0) {
      try { process.kill(-pid, "SIGTERM"); } catch {}
    }
    entry.process.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => {
        try { entry.process.kill("SIGKILL"); } catch {}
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
