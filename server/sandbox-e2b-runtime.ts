import crypto from "node:crypto";
import { E2B_TRIAL, RemoteExecutionError, remoteProjectEnvironment, createOutputRedactor, type UploadFile } from "./sandbox-e2b-policy";

export interface RemoteLease {
  leaseId: string;
  projectId: string;
  ownerId: string;
  sandboxId?: string;
  phase: "creating" | "running" | "command";
  startedAt: number;
  expiresAt: number;
  pid?: number;
}
export interface RemoteLeaseStore {
  reserve(lease: RemoteLease): Promise<boolean>;
  get(projectId: string): Promise<RemoteLease | null>;
  save(lease: RemoteLease): Promise<void>;
  release(lease: RemoteLease): Promise<void>;
  claimCommand(lease: RemoteLease, commandId: string): Promise<boolean>;
  finishCommand(lease: RemoteLease, commandId: string): Promise<void>;
}
export interface RemoteHandle { pid: number; wait(): Promise<unknown> }
export interface RemoteSandbox {
  id: string;
  upload(files: UploadFile[]): Promise<void>;
  verify(): Promise<{ cpuCount: number; memoryMB: number; privateTraffic: boolean }>;
  run(command: string, options: {
    background: boolean; timeoutMs: number; env: Record<string, string>;
    stdout: (text: string) => void; stderr: (text: string) => void;
  }): Promise<RemoteHandle | { exitCode: number }>;
  probe(): Promise<boolean>;
  kill(): Promise<void>;
  preview(): { url: string; token: string };
}
export interface RemoteProvider {
  create(lease: RemoteLease): Promise<RemoteSandbox>;
  connect(lease: RemoteLease): Promise<RemoteSandbox>;
  kill(lease: RemoteLease, sandbox?: RemoteSandbox): Promise<void>;
}
type Output = (ownerId: string, projectId: string, stream: "stdout" | "stderr", text: string) => void;

/** No child_process, host shell, or host-environment fallback exists here. */
export class E2BRuntime {
  private readonly destroying = new Map<string, Promise<void>>();
  constructor(
    private readonly store: RemoteLeaseStore,
    private readonly provider: RemoteProvider,
    private readonly files: (projectId: string) => UploadFile[],
    private readonly validateCommand: (command: string) => string,
    private readonly enabled: () => boolean,
    private readonly log: Output,
  ) {}

  private assertEnabled() {
    if (!this.enabled()) throw new RemoteExecutionError("خدمة التشغيل المعزولة جاهزة للربط، لكن الاختبار المستهلك للرصيد لم يُفعّل بعد.", 503);
  }

  private async create(projectId: string, ownerId: string) {
    this.assertEnabled();
    // Validate/read files before reserving or creating billable resources.
    const files = this.files(projectId);
    const lease: RemoteLease = {
      leaseId: crypto.randomUUID(), projectId, ownerId, phase: "creating",
      startedAt: Date.now(), expiresAt: Date.now() + E2B_TRIAL.timeoutMs + 30_000,
    };
    if (!await this.store.reserve(lease)) {
      throw new RemoteExecutionError("هناك تشغيل تجريبي قائم؛ أوقفه أو انتظر انتهاء مدته.");
    }
    let sandbox: RemoteSandbox | undefined;
    try {
      sandbox = await this.provider.create(lease);
      lease.sandboxId = sandbox.id;
      await this.store.save(lease);
      const info = await sandbox.verify();
      if (!info.privateTraffic || info.cpuCount > E2B_TRIAL.maxCpuCount
        || info.cpuCount < 1 || info.memoryMB > E2B_TRIAL.maxMemoryMB || info.memoryMB < 128) {
        throw new RemoteExecutionError("موارد المزود أو خصوصية المعاينة لا تطابق حدود الاختبار.", 502);
      }
      await sandbox.upload(files);
      return { lease, sandbox };
    } catch {
      // Creation can succeed remotely despite an HTTP timeout. In that case
      // retain the reservation until the provider's hard lifetime has passed.
      if (sandbox) await this.destroy(lease, sandbox);
      throw new RemoteExecutionError("تعذر تجهيز مساحة التشغيل؛ لم يُستخدم تشغيل محلي بديل.", 502);
    }
  }

  private async destroy(lease: RemoteLease, sandbox: RemoteSandbox) {
    let cleanup = this.destroying.get(lease.leaseId);
    if (!cleanup) {
      cleanup = (async () => {
        // A failed kill MUST NOT free the global capacity slot.
        await this.provider.kill(lease, sandbox);
        await this.store.release(lease);
      })();
      this.destroying.set(lease.leaseId, cleanup);
    }
    try { await cleanup; }
    finally { if (this.destroying.get(lease.leaseId) === cleanup) this.destroying.delete(lease.leaseId); }
  }

  private output(lease: RemoteLease, env: Record<string, string>, sandbox: RemoteSandbox) {
    let bytes = 0;
    let truncated = false;
    let output = "";
    const append = (stream: "stdout" | "stderr", text: string) => {
      output = `${output}${text}`.slice(-24_000);
      this.log(lease.ownerId, lease.projectId, stream, text);
    };
    const secrets = Object.values(env);
    const stdout = createOutputRedactor(secrets, text => append("stdout", text));
    const stderr = createOutputRedactor(secrets, text => append("stderr", text));
    const push = (stream: "stdout" | "stderr", text: string) => {
      if (truncated) return;
      bytes += Buffer.byteLength(text);
      if (bytes > E2B_TRIAL.maxOutputBytes) {
        truncated = true;
        append("stderr", "\nتجاوز الأمر حد السجل؛ طُلب إيقاف مساحة التشغيل.\n");
        void this.destroy(lease, sandbox).catch(() => {});
        return;
      }
      (stream === "stdout" ? stdout : stderr).push(text);
    };
    return {
      stdout: (text: string) => push("stdout", text),
      stderr: (text: string) => push("stderr", text),
      flush: () => { stdout.flush(); stderr.flush(); },
      text: () => output,
      truncated: () => truncated,
    };
  }

  async start(projectId: string, ownerId: string, options: {
    startCmd: string; installCmd?: string; env?: Record<string, string>;
  }) {
    this.assertEnabled();
    const startCmd = this.validateCommand(options.startCmd);
    const installCmd = options.installCmd ? this.validateCommand(options.installCmd) : "";
    const env = remoteProjectEnvironment(options.env);
    // Never stop a running project simply because a new start was requested.
    if (await this.store.get(projectId)) throw new RemoteExecutionError("أوقف التشغيل الحالي قبل بدء نسخة جديدة.");
    const { lease, sandbox } = await this.create(projectId, ownerId);
    const sink = this.output(lease, env, sandbox);
    try {
      // The initial profile is offline even during installation. Packages must
      // exist in the provider template; no permissive DNS/egress exception.
      if (installCmd) {
        const install = await sandbox.run(installCmd, {
          background: false, timeoutMs: E2B_TRIAL.commandTimeoutMs, env: { CI: "true" },
          stdout: sink.stdout, stderr: sink.stderr,
        });
        if (!("exitCode" in install) || install.exitCode !== 0) throw new Error("install failed");
      }
      const handle = await sandbox.run(startCmd, {
        background: true, timeoutMs: E2B_TRIAL.timeoutMs, env,
        stdout: sink.stdout, stderr: sink.stderr,
      }) as RemoteHandle;
      lease.pid = handle.pid;
      const deadline = Math.min(Date.now() + 30_000, lease.expiresAt - 30_000);
      let exited = false;
      void handle.wait().catch(() => {}).finally(async () => {
        exited = true;
        sink.flush();
        try { await this.destroy(lease, sandbox); } catch { /* persisted reservation remains */ }
      });
      while (!exited && Date.now() < deadline) {
        if (await sandbox.probe()) {
          if (exited || sink.truncated()) break;
          lease.phase = "running";
          await this.store.save(lease);
          this.log(ownerId, projectId, "stdout", "بدأ التشغيل في مساحة منفصلة لمدة لا تتجاوز دقيقتين.\n");
          return { port: E2B_TRIAL.port, pid: lease.pid || 0 };
        }
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      throw new Error("not ready");
    } catch {
      sink.flush();
      await this.destroy(lease, sandbox);
      throw new RemoteExecutionError("لم يكتمل بدء التشغيل؛ راجع السجل. شبكة الاختبار مغلقة، فلا يمكن تنزيل تبعيات ناقصة.", 422);
    }
  }

  async command(projectId: string, ownerId: string, command: string, variables: Record<string, string> = {}) {
    this.assertEnabled();
    const safeCommand = this.validateCommand(command);
    const env = remoteProjectEnvironment(variables);
    let lease = await this.store.get(projectId);
    const ephemeral = !lease;
    let sandbox: RemoteSandbox;
    if (lease) {
      if (lease.phase === "creating" || !lease.sandboxId) throw new RemoteExecutionError("انتظر اكتمال بدء التشغيل.");
      sandbox = await this.provider.connect(lease);
    } else {
      ({ lease, sandbox } = await this.create(projectId, ownerId));
      lease.phase = "command";
      await this.store.save(lease);
    }
    const commandId = crypto.randomUUID();
    if (!await this.store.claimCommand(lease, commandId)) {
      if (ephemeral) await this.destroy(lease, sandbox);
      throw new RemoteExecutionError("يوجد أمر آخر قيد التنفيذ في المشروع.");
    }
    const sink = this.output({ ...lease, ownerId }, env, sandbox);
    let ok = false;
    try {
      const result = await sandbox.run(safeCommand, {
        background: false, timeoutMs: E2B_TRIAL.commandTimeoutMs, env,
        stdout: sink.stdout, stderr: sink.stderr,
      });
      ok = "exitCode" in result && result.exitCode === 0 && !sink.truncated();
    } catch { sink.stderr("\nفشل الأمر أو انتهت مهلته.\n"); }
    finally {
      sink.flush();
      if (ephemeral) await this.destroy(lease, sandbox);
      else await this.store.finishCommand(lease, commandId);
    }
    return { ok, output: sink.text() };
  }

  async stop(projectId: string) {
    // Cleanup remains permitted even if a feature flag/key was disabled.
    const lease = await this.store.get(projectId);
    if (!lease) return;
    if (!lease.sandboxId) throw new RemoteExecutionError("يجري إنشاء المساحة؛ سيوقفها حد المزود إذا تعذر الاتصال بها.");
    await this.destroy(lease, { id: lease.sandboxId } as RemoteSandbox);
  }

  async status(projectId: string) {
    const lease = await this.store.get(projectId);
    if (!lease) return { isRunning: false, port: null, pid: null, uptime: 0 };
    return {
      isRunning: lease.phase === "running", busy: true,
      port: lease.phase === "running" ? E2B_TRIAL.port : null,
      pid: lease.pid || null, uptime: Date.now() - lease.startedAt,
      expiresAt: lease.expiresAt - 30_000,
    };
  }

  async preview(projectId: string) {
    this.assertEnabled();
    const lease = await this.store.get(projectId);
    if (!lease || lease.phase !== "running") throw new RemoteExecutionError("المشروع غير مشغّل.", 404);
    return (await this.provider.connect(lease)).preview();
  }
}
