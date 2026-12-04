import mongoose from "mongoose";
import type { Sandbox, SandboxOpts, CommandHandle } from "e2b";
import { container } from "./infrastructure/container";
import { TOKENS } from "./infrastructure/tokens";
import { FeatureFlag, type FeatureFlagEngine } from "./infrastructure/feature-flags";
import { sanitizeCommand, recordSandboxLog } from "./sandbox-runner";
import { E2B_TRIAL, RemoteExecutionError, collectRuntimeFiles } from "./sandbox-e2b-policy";
import { E2BRuntime, type RemoteLease, type RemoteLeaseStore, type RemoteProvider, type RemoteSandbox } from "./sandbox-e2b-runtime";

// A single persistent capacity slot for the initial, explicitly approved trial.
// _id's built-in unique index prevents duplicate starts across server replicas.
const slotSchema = new mongoose.Schema({
  _id: String, leaseId: String, projectId: String, ownerId: String,
  sandboxId: String, phase: String, startedAt: Number, expiresAt: Number,
  pid: Number, busyCommand: { type: String, default: "" },
}, { timestamps: true });
const Slot = mongoose.models.SandboxE2BSlot || mongoose.model("SandboxE2BSlot", slotSchema);
const SLOT_ID = "trial-0";

function getFlags() {
  return container.resolve<FeatureFlagEngine>(TOKENS.FeatureFlags);
}

export function getE2BAvailability() {
  const configured = Boolean(process.env.E2B_API_KEY);
  let enabled = false;
  try { enabled = getFlags().isEnabled(FeatureFlag.QIROX_BUILD_E2B_V2); }
  catch { /* Infrastructure is not ready: remain safely disabled. */ }
  return {
    available: configured && enabled,
    configured,
    provider: "e2b",
    code: configured ? (enabled ? "E2B_TRIAL_ENABLED" : "E2B_TRIAL_APPROVAL_REQUIRED") : "ISOLATED_RUNNER_REQUIRED",
    message: configured
      ? (enabled ? "التشغيل التجريبي محدود بدقيقتين، ومساحة واحدة وشبكة مغلقة. تظهر تعديلات الملفات بعد إعادة التشغيل."
        : "أضيف مفتاح خدمة التشغيل المعزولة. التشغيل متوقف لحين الموافقة على اختبار محدود يستهلك الرصيد.")
      : "التشغيل والبناء متوقفان بأمان: لم تُربط خدمة تشغيل معزولة بعد. يمكنك تحرير الملفات ومراجعة تغييرات الذكاء الاصطناعي وحفظها.",
    // Actual provider resources are checked for each creation, not inferred
    // from the unrelated proposed local ulimit settings.
    limitsEnforced: false,
    trialProfile: { timeoutMs: E2B_TRIAL.timeoutMs, concurrentSandboxes: 1, offline: true },
  };
}

const store: RemoteLeaseStore = {
  async reserve(lease) {
    try {
      return Boolean(await (Slot as any).findOneAndUpdate(
        { _id: SLOT_ID, expiresAt: { $lte: Date.now() } },
        { $set: { ...lease, sandboxId: "", busyCommand: "", pid: null } },
        { upsert: true, new: true },
      ).lean());
    } catch (error: any) {
      if (error.code === 11000) return false;
      throw error;
    }
  },
  async get(projectId) {
    const entry = await (Slot as any).findOne({ _id: SLOT_ID, projectId, expiresAt: { $gt: Date.now() } }).lean();
    return entry as unknown as RemoteLease | null;
  },
  async save(lease) {
    const result = await Slot.updateOne({ _id: SLOT_ID, leaseId: lease.leaseId }, { $set: lease });
    if (result.matchedCount !== 1) throw new RemoteExecutionError("تغيرت جلسة التشغيل؛ أعد المحاولة.");
  },
  async release(lease) {
    await Slot.updateOne({ _id: SLOT_ID, leaseId: lease.leaseId }, {
      $set: { expiresAt: 0, phase: "stopped", sandboxId: "", busyCommand: "" },
    });
  },
  async claimCommand(lease, commandId) {
    const result = await Slot.updateOne({
      _id: SLOT_ID, leaseId: lease.leaseId, busyCommand: "",
      expiresAt: { $gt: Date.now() },
    }, { $set: { busyCommand: commandId } });
    return result.modifiedCount === 1;
  },
  async finishCommand(lease, commandId) {
    await Slot.updateOne({ _id: SLOT_ID, leaseId: lease.leaseId, busyCommand: commandId }, {
      $set: { busyCommand: "" },
    });
  },
};

// Lazy, real ESM import: keep the SDK out of the legacy production CJS bundle.
const loadSDK = () => (new Function("return import('e2b')")() as Promise<typeof import("e2b")>);
function connectionOptions() {
  if (!process.env.E2B_API_KEY) throw new RemoteExecutionError("مفتاح خدمة التشغيل غير متاح.", 503);
  return {
    apiKey: process.env.E2B_API_KEY,
    requestTimeoutMs: 15_000, retries: 0, debug: false, httpVersion: "1.1" as const,
  };
}

function wrapSandbox(sandbox: Sandbox): RemoteSandbox {
  function preview() {
    const url = `https://${sandbox.getHost(E2B_TRIAL.port)}`;
    // Never forward platform cookies or provider keys to user-chosen hosts.
    if (!/^https:\/\/3000-[a-z0-9-]+\.e2b\.app$/.test(url) || !sandbox.trafficAccessToken) {
      throw new RemoteExecutionError("عنوان المعاينة الخاص بالمزود غير صالح.", 502);
    }
    return { url, token: sandbox.trafficAccessToken };
  }
  return {
    id: sandbox.sandboxId,
    async upload(files) { await sandbox.files.write(files, { requestTimeoutMs: 20_000 }); },
    async verify() {
      const info = await sandbox.getInfo({ requestTimeoutMs: 10_000 });
      return {
        cpuCount: info.cpuCount, memoryMB: info.memoryMB,
        privateTraffic: info.network?.allowPublicTraffic === false
          && info.lifecycle?.onTimeout === "kill" && !info.lifecycle?.autoResume,
      };
    },
    async run(command, options) {
      const shared = {
        cwd: E2B_TRIAL.cwd, user: "user",
        envs: options.env, timeoutMs: options.timeoutMs,
        requestTimeoutMs: options.timeoutMs + 5000,
        onStdout: options.stdout, onStderr: options.stderr,
      };
      if (options.background) {
        const handle = await sandbox.commands.run(command, { ...shared, background: true });
        return { pid: handle.pid, wait: () => handle.wait() } as CommandHandle;
      }
      const result = await sandbox.commands.run(command, { ...shared, background: false });
      return { exitCode: result.exitCode };
    },
    async probe() {
      const target = preview();
      try {
        const response = await fetch(target.url, {
          headers: { "e2b-traffic-access-token": target.token },
          redirect: "manual", signal: AbortSignal.timeout(1500),
        });
        await response.body?.cancel();
        return response.status >= 200 && response.status < 400;
      } catch { return false; }
    },
    async kill() { await sandbox.kill({ requestTimeoutMs: 10_000 }); },
    preview,
  };
}

const liveSandboxes = new Map<string, Sandbox>();
const provider: RemoteProvider = {
  async create(lease) {
    const { Sandbox } = await loadSDK();
    const opts: SandboxOpts = {
      ...connectionOptions(),
      // Explicit settings, independent of project defaults or SDK age.
      timeoutMs: E2B_TRIAL.timeoutMs,
      apiHeaders: { "Idempotency-Key": lease.leaseId },
      network: {
        allowPublicTraffic: false, denyOut: ["0.0.0.0/0"], allowOut: [],
        maskRequestHost: `localhost:${E2B_TRIAL.port}`,
      },
      lifecycle: { onTimeout: "kill", autoResume: false },
      metadata: { qiroxLease: lease.leaseId, qiroxProject: lease.projectId },
    };
    const sandbox = await Sandbox.create("base", opts);
    liveSandboxes.set(lease.sandboxId || sandbox.sandboxId, sandbox);
    return wrapSandbox(sandbox);
  },
  async connect(lease) {
    if (!lease.sandboxId) throw new RemoteExecutionError("المساحة لم تجهز بعد.");
    const cached = liveSandboxes.get(lease.sandboxId);
    if (cached) return wrapSandbox(cached);
    const { Sandbox } = await loadSDK();
    const opts = connectionOptions();
    // Check state first: connect must not resume a paused/billable workload.
    const info = await Sandbox.getInfo(lease.sandboxId, opts);
    if (info.state !== "running" || info.metadata?.qiroxLease !== lease.leaseId
      || info.metadata?.qiroxProject !== lease.projectId) {
      throw new RemoteExecutionError("انتهت جلسة التشغيل أو لا تطابق المشروع.", 410);
    }
    const sandbox = await Sandbox.connect(lease.sandboxId, opts);
    liveSandboxes.set(lease.sandboxId, sandbox);
    return wrapSandbox(sandbox);
  },
  async kill(lease) {
    if (!lease.sandboxId) return;
    const { Sandbox, SandboxNotFoundError } = await loadSDK();
    try {
      await Sandbox.kill(lease.sandboxId, { ...connectionOptions(), requestTimeoutMs: 10_000 });
    } catch (error: any) {
      if (!(error instanceof SandboxNotFoundError)) throw error;
    } finally {
      liveSandboxes.delete(lease.sandboxId);
    }
  },
};

export const e2bRuntime = new E2BRuntime(
  store, provider, collectRuntimeFiles, command => sanitizeCommand(command),
  () => getE2BAvailability().available,
  (owner, project, stream, text) => recordSandboxLog(owner, project, stream, text),
);

export async function hasRemoteRuntimeLease(projectId: string) {
  return Boolean(await store.get(projectId));
}
