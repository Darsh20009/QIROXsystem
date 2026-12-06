// @ts-nocheck
/**
 * QIROX Deployment Cloud
 * Real deployments via Vercel API (when VERCEL_TOKEN set) with simulation fallback
 * AI error analysis via OpenAI GPT-4o
 * Subdomain routing: [slug].qiroxstudio.online → served from this server
 */
import type { Express, Request, Response, NextFunction } from "express";
import OpenAI from "openai";
import crypto from "node:crypto";
import { getExternalAIModel, getOpenAIClient, hasExternalAI } from "./lib/openai-client";
import { decryptGitHubToken, encryptGitHubToken } from "./github-token-crypto";
import { DeploymentProjectModel, DeploymentRunModel } from "./models";
import {
  deleteManagedService,
  assertProviderReady,
  getCapacitySnapshot,
  getDeploymentProvidersConfig,
  getManagedDeployment,
  isHealthyDeploymentHttpStatus,
  isRealDeployment,
  isDeploymentProvider,
  listManagedRollbackCandidates,
  normalizeProviderHealthUrl,
  normalizeVercelRollbackCandidates,
  rollbackManagedDeployment,
  stopManagedService,
  triggerManagedDeployment,
  type DeploymentProvider,
} from "./deployment-providers";
import { existsSync, mkdirSync, writeFileSync } from "fs";
import path from "path";
import os from "os";
import { dispatchNotification } from "./notifications/service";

const BASE_DOMAIN = process.env.QIROX_CLOUD_DOMAIN || "deployment.qiroxstudio.online";
const VERCEL_TOKEN = process.env.VERCEL_TOKEN || process.env.VERCEL_API_TOKEN || "";
const DEPLOYMENT_MANAGEMENT_ROLES = ["admin", "manager", "developer"];

function defaultDeploymentProvider(): DeploymentProvider {
  return VERCEL_TOKEN ? "vercel" : "simulation";
}

function canManageDeployment(user: any, project?: any): boolean {
  if (!user || !DEPLOYMENT_MANAGEMENT_ROLES.includes(user.role)) return false;
  return ["admin", "manager"].includes(user.role) || !project || String(project.ownerId) === String(user._id);
}

function sanitizeLogoUrl(value: unknown): string {
  const logoUrl = String(value || "").trim();
  if (!logoUrl) return "";
  if (logoUrl.startsWith("/")) return logoUrl.slice(0, 500);
  try {
    const parsed = new URL(logoUrl);
    return ["http:", "https:"].includes(parsed.protocol) ? logoUrl.slice(0, 500) : "";
  } catch {
    return "";
  }
}

function toPublicDeploymentProject(project: any) {
  if (!project) return project;
  const raw = typeof project.toObject === "function" ? project.toObject() : project;
  const { githubToken: _githubToken, envVars, ...safe } = raw;
  return {
    ...safe,
    envVars: (envVars || []).map((item: any) => ({
      key: item.key || "",
      isSecret: Boolean(item.isSecret),
      // Secret values are write-only. A blank secret value in a later update
      // preserves the existing value; deleting the row explicitly removes it.
      value: item.isSecret ? "" : String(item.value || ""),
      hasValue: Boolean(item.value),
    })),
  };
}

function mergeEnvironmentVariables(existing: any[] = [], incoming: any[]) {
  if (!Array.isArray(incoming)) return existing;
  const existingByKey = new Map(existing.map(item => [String(item.key || ""), item]));
  return incoming
    .filter(item => String(item?.key || "").trim())
    .map(item => {
      const key = String(item.key).trim();
      const isSecret = Boolean(item.isSecret);
      const previous = existingByKey.get(key);
      const requestedValue = String(item.value || "");
      return {
        key,
        isSecret,
        value: isSecret && !requestedValue && previous?.isSecret ? previous.value : requestedValue,
      };
    });
}

async function auditDeploymentAction(req: Request | null, user: any, action: string, project: any, details: Record<string, unknown> = {}) {
  try {
    const { ActivityLogModel } = await import("./models");
    await ActivityLogModel.create({
      userId: user?._id || null,
      action,
      entity: "deployment_project",
      entityId: String(project?._id || project?.id || ""),
      details: { provider: project?.provider || defaultDeploymentProvider(), ...details },
      ip: req?.ip || "",
    });
  } catch {
    // Auditing must not make a provider deployment unavailable.
  }
}

async function notifyDeploymentFailure(project: any, run: any, reason: string) {
  try {
    const { UserModel } = await import("./models");
    const owner = await UserModel.findById(project.ownerId).select("fullName username email");
    if (!owner?.email) return;
    await dispatchNotification({
      event: "deployment_failed",
      idempotencyKey: `deployment-failed:${String(run._id)}:${String(project.provider || "")}`,
      recipient: {
        userId: String(owner._id),
        name: owner.fullName || owner.username || "QIROX",
        email: owner.email,
      },
      subject: `فشل نشر ${project.name}`,
      message: `تعذر نشر مشروع ${project.name} عبر ${project.provider || "المزود المحدد"}. راجع سجل النشر لمعرفة السبب: ${reason.slice(0, 280)}`,
      actionUrl: `/employee/deployment-cloud/${project._id}`,
      channels: ["email"],
      metadata: { projectId: String(project._id), runId: String(run._id), provider: project.provider || "" },
    });
  } catch {
    // Notification delivery is intentionally best-effort after a durable run
    // failure has already been written to the database.
  }
}

function getAIClient(): { client: OpenAI; model: string } {
  // Use QIROX's local-first OpenAI-compatible adapter. When an external
  // provider is configured it remains available, but deployment analysis and
  // documentation must not fail just because OPENAI_API_KEY is absent.
  return {
    client: getOpenAIClient(),
    model: hasExternalAI() ? getExternalAIModel() : "qirox-local-qwen2.5-0.5b",
  };
}

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
}

function randomColor(): string {
  const colors = ["#6366f1", "#7c3aed", "#8b5cf6", "#2563eb", "#0ea5e9", "#0891b2", "#14b8a6"];
  return colors[Math.floor(Math.random() * colors.length)];
}

async function githubFetch(url: string, token: string) {
  const res = await fetch(`https://api.github.com${url}`, {
    headers: {
      Authorization: `token ${token}`,
      Accept: "application/vnd.github.v3+json",
      "User-Agent": "QiroxDeployCloud/2.0",
    },
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
  return res.json();
}

// A deployment-wide token is useful for managed installations and is kept
// server-side. User OAuth/PAT tokens still take precedence when supplied.
function getManagedGitHubToken(): string {
  return process.env.GITHUB_PERSONAL_ACCESS_TOKEN
    || process.env.QIROX_CLOUD_GITHUB_TOKEN
    || "";
}

function resolveGitHubToken(req: Request, bodyToken?: string): string {
  const token = bodyToken
    || (req as any).session?.githubDeployToken
    || (req as any).user?.githubDeployToken
    || getManagedGitHubToken();
  return decryptGitHubToken(token);
}

function detectFramework(files: string[]): string {
  if (files.includes("next.config.js") || files.includes("next.config.ts")) return "Next.js";
  if (files.includes("vite.config.ts") || files.includes("vite.config.js")) return "Vite";
  if (files.includes("nuxt.config.ts") || files.includes("nuxt.config.js")) return "Nuxt.js";
  if (files.includes("astro.config.mjs")) return "Astro";
  if (files.includes("remix.config.js")) return "Remix";
  if (files.includes("svelte.config.js")) return "SvelteKit";
  if (files.includes("angular.json")) return "Angular";
  if (files.includes("gatsby-config.js")) return "Gatsby";
  if (files.includes("package.json")) return "Node.js";
  if (files.includes("requirements.txt") || files.includes("pyproject.toml")) return "Python";
  return "Static";
}

/* ══════════════════════════════════════════════════════════════
   VERCEL INTEGRATION — Real deployments
══════════════════════════════════════════════════════════════ */

async function vercelFetch(path: string, method = "GET", body?: any) {
  if (!VERCEL_TOKEN) throw new Error("VERCEL_TOKEN غير مُعدَّ");
  const res = await fetch(`https://api.vercel.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${VERCEL_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const errText = await res.text();
    const safeSummary = errText
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]")
      .replace(/[A-Za-z0-9_-]{28,}/g, "[redacted]")
      .slice(0, 220);
    throw new Error(`Vercel API ${res.status}${safeSummary ? `: ${safeSummary}` : ""}`);
  }
  return res.json();
}

async function listVercelRollbackCandidates(project: any) {
  if (!project.vercelProjectId) throw new Error("لا يوجد معرف مشروع Vercel لعرض الإصدارات السابقة.");
  const query = new URLSearchParams({
    projectId: String(project.vercelProjectId),
    target: "production",
    limit: "30",
  });
  const result = await vercelFetch(`/v6/deployments?${query.toString()}`);
  return normalizeVercelRollbackCandidates(result?.deployments || []);
}

async function rollbackVercelDeployment(project: any, deploymentId: string) {
  if (!project.vercelProjectId) throw new Error("لا يوجد معرف مشروع Vercel للاستعادة.");
  const query = new URLSearchParams({ description: "QIROX rollback after failed deployment" });
  return vercelFetch(
    `/v1/projects/${encodeURIComponent(String(project.vercelProjectId))}/rollback/${encodeURIComponent(deploymentId)}?${query.toString()}`,
    "POST",
  );
}

async function checkDeploymentHealth(provider: DeploymentProvider, value: unknown) {
  const url = normalizeProviderHealthUrl(provider, value);
  if (!url) {
    return { ok: false, status: null, attempts: 0, reason: "رابط مزود النشر غير صالح للفحص الآمن." };
  }
  let lastStatus: number | null = null;
  let lastReason = "لم يصل رد من الموقع.";
  for (let attempt = 1; attempt <= 3; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(url, {
        method: "GET",
        redirect: "manual",
        headers: { Range: "bytes=0-0", "User-Agent": "QIROX-Deployment-Health-Check/1.0" },
        signal: controller.signal,
      });
      lastStatus = response.status;
      await response.body?.cancel().catch(() => {});
      if (isHealthyDeploymentHttpStatus(response.status)) {
        return { ok: true, status: response.status, attempts: attempt, reason: `استجابة HTTP ${response.status}` };
      }
      lastReason = `استجابة HTTP ${response.status}`;
    } catch (error: any) {
      lastReason = error?.name === "AbortError" ? "انتهت مهلة الاتصال." : "تعذر الاتصال بالموقع.";
    } finally {
      clearTimeout(timeout);
    }
    if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 1000));
  }
  return { ok: false, status: lastStatus, attempts: 3, reason: lastReason };
}

function addHealthCheckLog(run: any, result: any, context: string) {
  run.logs.push({
    time: new Date(),
    level: result.ok ? "success" : "error",
    message: `==> فحص الموقع ${context}: ${result.ok ? "نجح" : "لم ينجح"}؛ HTTP ${result.status ?? "لا يوجد"}؛ ${result.reason}؛ ${result.attempts} محاولة.`,
  });
}

async function deployViaVercel(run: any, project: any): Promise<void> {
  try {
    run.logs.push({ time: new Date(), level: "info", message: "==> QIROX Cloud: نشر عبر Vercel" });
    run.logs.push({ time: new Date(), level: "info", message: `==> المستودع: ${project.githubOwner}/${project.githubRepo} (${project.githubBranch})` });
    run.status = "building";
    run.startedAt = new Date();
    await run.save();
    await DeploymentProjectModel.findByIdAndUpdate(project._id, { status: "building" });

    // Create Vercel project (or get existing)
    let vercelProjectId = project.vercelProjectId;
    if (!vercelProjectId) {
      run.logs.push({ time: new Date(), level: "info", message: "==> إنشاء مشروع Vercel..." });
      await run.save();
      try {
        const vProject = await vercelFetch("/v10/projects", "POST", {
          name: project.slug,
          framework: getVercelFramework(project.framework),
          gitRepository: {
            type: "github",
            repo: `${project.githubOwner}/${project.githubRepo}`,
          },
          buildCommand: project.buildCommand !== "npm run build" ? project.buildCommand : undefined,
          outputDirectory: project.outputDir !== "dist" ? project.outputDir : undefined,
          installCommand: "npm install",
        });
        vercelProjectId = vProject.id;
        await DeploymentProjectModel.findByIdAndUpdate(project._id, { vercelProjectId });
        run.logs.push({ time: new Date(), level: "success", message: `==> مشروع Vercel: ${vProject.name} (${vProject.id})` });
      } catch (e: any) {
        // Project might already exist
        run.logs.push({ time: new Date(), level: "warn", message: `==> تحذير: ${e.message}` });
      }
      await run.save();
    }

    // Create deployment
    run.logs.push({ time: new Date(), level: "info", message: "==> بدء عملية النشر على Vercel..." });
    await run.save();

    const deployPayload: any = {
      name: project.slug,
      gitSource: {
        type: "github",
        repoId: project.githubRepoId,
        ref: project.githubBranch,
        sha: run.commitSha || undefined,
      },
      target: "production",
      env: (project.envVars || []).reduce((acc: any, ev: any) => {
        if (!ev.isSecret) acc[ev.key] = ev.value;
        return acc;
      }, {}),
    };

    if (vercelProjectId) deployPayload.projectId = vercelProjectId;

    const deployment = await vercelFetch("/v13/deployments", "POST", deployPayload);
    const deploymentId = deployment.id || deployment.uid;

    run.logs.push({ time: new Date(), level: "info", message: `==> معرف النشر: ${deploymentId}` });
    run.logs.push({ time: new Date(), level: "info", message: "==> جاري بناء المشروع على Vercel..." });
    await run.save();

    // Poll for completion (up to 5 minutes)
    const maxWait = 300000;
    const pollInterval = 4000;
    const startTime = Date.now();
    let finalUrl = "";

    while (Date.now() - startTime < maxWait) {
      await new Promise(r => setTimeout(r, pollInterval));
      try {
        const status = await vercelFetch(`/v13/deployments/${deploymentId}`);
        const state = status.readyState || status.status;

        if (state === "READY" || state === "ready") {
          finalUrl = status.url ? `https://${status.url}` : `https://${project.slug}.vercel.app`;
          const health = await checkDeploymentHealth("vercel", finalUrl);
          addHealthCheckLog(run, health, "بعد النشر");
          await run.save();
          if (!health.ok) {
            const error: any = new Error(`فشل فحص الموقع بعد النشر: ${health.reason}`);
            error.code = "health_check_failed";
            throw error;
          }
          run.logs.push({ time: new Date(), level: "success", message: `==> ✅ النشر نجح!` });
          run.logs.push({ time: new Date(), level: "success", message: `==> الرابط: ${finalUrl}` });
          run.status = "success";
          run.completedAt = new Date();
          run.buildDuration = Math.round((Date.now() - run.startedAt.getTime()) / 1000);
          await run.save();

          await DeploymentProjectModel.findByIdAndUpdate(project._id, {
            status: "live",
            lastDeployAt: new Date(),
            $inc: { deployCount: 1 },
            domain: finalUrl.replace("https://", ""),
            vercelDeploymentId: deploymentId,
            vercelProjectId,
          });
          return;
        }

        if (state === "ERROR" || state === "error" || state === "CANCELED") {
          throw new Error(`فشل النشر على Vercel: ${state}`);
        }

        if (state === "BUILDING" || state === "building") {
          run.logs.push({ time: new Date(), level: "cmd", message: `  » Vercel: بناء... (${Math.round((Date.now() - startTime) / 1000)}ث)` });
        }
        await run.save();
      } catch (pollErr: any) {
        if (pollErr.message.includes("فشل")) throw pollErr;
      }
    }
    throw new Error("انتهت مهلة الانتظار (5 دقائق)");
  } catch (err: any) {
    run.status = "failed";
    run.error = err.message;
    run.completedAt = new Date();
    run.buildDuration = Math.round((Date.now() - (run.startedAt?.getTime() || Date.now())) / 1000);
    run.logs.push({ time: new Date(), level: "error", message: `==> ❌ فشل النشر: ${err.message}` });
    await run.save();
    await DeploymentProjectModel.findByIdAndUpdate(project._id, {
      status: "failed",
      providerStatus: err?.code === "health_check_failed" ? "health_check_failed" : "failed",
      providerLastCheckedAt: new Date(),
    });
  }
}

function getVercelFramework(framework: string): string | undefined {
  const map: Record<string, string> = {
    "Next.js": "nextjs",
    "Vite": "vite",
    "Nuxt.js": "nuxtjs",
    "Astro": "astro",
    "SvelteKit": "sveltekit",
    "Angular": "angular",
    "Gatsby": "gatsby",
    "Static": "html",
  };
  return map[framework];
}

/* ══════════════════════════════════════════════════════════════
   SIMULATION fallback (when no VERCEL_TOKEN)
══════════════════════════════════════════════════════════════ */

function buildLogs(framework: string, projectName: string, branch: string, commitSha: string) {
  return [
    { level: "info", message: "==> محاكاة فقط: لم يتم الاتصال بمزود نشر خارجي.", delay: 0 },
    { level: "info", message: `==> المشروع: ${projectName} (${branch || "main"}) — الإطار: ${framework}.`, delay: 300 },
    { level: "success", message: "==> انتهت المحاكاة. لم تُرفع ملفات ولم يُنشأ رابط عام.", delay: 700 },
  ];
}

async function simulateDeploy(run: any, project: any): Promise<void> {
  const logs = buildLogs(project.framework || "Vite", project.name, project.githubBranch, run.commitSha || "");
  run.status = "building";
  run.startedAt = new Date();
  await run.save();
  await DeploymentProjectModel.findByIdAndUpdate(project._id, {
    status: "building",
    domain: "",
    isSimulated: true,
  });

  let elapsed = 0;
  for (const log of logs) {
    const wait = log.delay - elapsed;
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    elapsed = log.delay;
    run.logs.push({ time: new Date(), level: log.level, message: log.message });
    await run.save();
  }

  run.status = "success";
  run.completedAt = new Date();
  run.buildDuration = Math.round((Date.now() - run.startedAt.getTime()) / 1000);
  await run.save();

  await DeploymentProjectModel.findByIdAndUpdate(project._id, {
    status: "idle",
    providerStatus: "simulation_complete",
    domain: "",
    isSimulated: true,
  });
}

/* ══════════════════════════════════════════════════════════════
   RAILWAY + RENDER — managed provider deployments
══════════════════════════════════════════════════════════════ */
async function deployViaManagedProvider(run: any, project: any): Promise<void> {
  const provider = (project.provider || "simulation") as DeploymentProvider;
  try {
    const capacity = getCapacitySnapshot(provider);
    await DeploymentProjectModel.findByIdAndUpdate(project._id, {
      capacityState: capacity.state,
      capacityCheckedAt: new Date(),
    });
    if (!capacity.confirmed) {
      throw new Error(`${capacity.message} لن يبدأ النشر حتى تتأكد السعة.`);
    }
    if (capacity.state === "exceeded") {
      throw new Error(`${capacity.message} أوقف أو وسّع الموارد قبل بدء نشر جديد.`);
    }

    run.provider = provider;
    run.status = "building";
    run.startedAt = new Date();
    run.logs.push({ time: new Date(), level: "info", message: `==> QIROX Cloud: النشر عبر ${provider}` });
    run.logs.push({ time: new Date(), level: "info", message: `==> فحص السعة: ${capacity.message}` });
    await run.save();
    await DeploymentProjectModel.findByIdAndUpdate(project._id, { status: "building", providerStatus: "building" });

    const initial = await triggerManagedDeployment(provider, project);
    Object.assign(project, initial);
    run.providerDeploymentId = initial.providerDeploymentId || "";
    run.logs.push({ time: new Date(), level: "info", message: "==> تم إنشاء/تحديث مورد المزود وبدء النشر." });
    if (initial.providerDeploymentId) {
      run.logs.push({ time: new Date(), level: "info", message: `==> معرف النشر الخارجي: ${initial.providerDeploymentId}` });
    }
    await run.save();
    await DeploymentProjectModel.findByIdAndUpdate(project._id, {
      ...initial,
      provider,
      providerStatus: initial.status || "building",
      providerLastCheckedAt: new Date(),
      isSimulated: false,
    });

    const startedAt = Date.now();
    const seenLogs = new Set<string>();
    while (Date.now() - startedAt < 300_000) {
      await new Promise(resolve => setTimeout(resolve, 5000));
      const remote = await getManagedDeployment(provider, project);
      project.domain = remote.domain || project.domain;
      project.providerStatus = remote.providerStatus || remote.status || "";
      project.providerLastCheckedAt = new Date();

      for (const entry of remote.logs || []) {
        const key = `${entry.time instanceof Date ? entry.time.toISOString() : entry.time}:${entry.message}`;
        if (!seenLogs.has(key)) {
          seenLogs.add(key);
          run.logs.push(entry);
        }
      }

      if (remote.status === "success") {
        const health = await checkDeploymentHealth(provider, remote.domain);
        addHealthCheckLog(run, health, "بعد النشر");
        await run.save();
        if (!health.ok) {
          const error: any = new Error(`فشل فحص الموقع بعد النشر: ${health.reason}`);
          error.code = "health_check_failed";
          throw error;
        }
        run.status = "success";
        run.completedAt = new Date();
        run.buildDuration = Math.round((Date.now() - run.startedAt.getTime()) / 1000);
        run.logs.push({ time: new Date(), level: "success", message: "==> تم النشر بنجاح." });
        if (remote.domain) run.logs.push({ time: new Date(), level: "success", message: `==> الرابط: https://${remote.domain}` });
        await run.save();
        await DeploymentProjectModel.findByIdAndUpdate(project._id, {
          status: "live",
          lastDeployAt: new Date(),
          $inc: { deployCount: 1 },
          domain: remote.domain || project.domain || "",
          providerStatus: remote.providerStatus || "live",
          providerLastCheckedAt: new Date(),
        });
        return;
      }

      if (remote.status === "failed" || remote.status === "suspended") {
        throw new Error(`أبلغ ${provider} بالحالة: ${remote.providerStatus || remote.status}`);
      }

      run.status = "deploying";
      await run.save();
      await DeploymentProjectModel.findByIdAndUpdate(project._id, {
        status: "deploying",
        domain: remote.domain || project.domain || "",
        providerStatus: remote.providerStatus || remote.status || "building",
        providerLastCheckedAt: new Date(),
      });
    }
    throw new Error("انتهت مهلة مراقبة النشر (5 دقائق). راجع حالة المزود ثم أعد المحاولة.");
  } catch (err: any) {
    run.status = "failed";
    run.error = String(err?.message || err);
    run.completedAt = new Date();
    run.buildDuration = Math.round((Date.now() - (run.startedAt?.getTime() || Date.now())) / 1000);
    run.logs.push({ time: new Date(), level: "error", message: `==> فشل النشر: ${run.error}` });
    await run.save();
    await DeploymentProjectModel.findByIdAndUpdate(project._id, {
      status: "failed",
      providerStatus: err?.code === "health_check_failed" ? "health_check_failed" : "failed",
      providerLastCheckedAt: new Date(),
    });
    await notifyDeploymentFailure(project, run, run.error);
  }
}

async function monitorManagedRollback(runId: string, projectId: string, provider: DeploymentProvider) {
  const startedAt = Date.now();
  let previousStatus = "";
  while (Date.now() - startedAt < 300_000) {
    await new Promise(resolve => setTimeout(resolve, 5000));
    const [run, project] = await Promise.all([
      DeploymentRunModel.findById(runId),
      DeploymentProjectModel.findById(projectId),
    ]);
    if (!run || !project || run.status !== "deploying") return;

    try {
      const remote = await getManagedDeployment(provider, project);
      const remoteStatus = String(remote?.status || "building");
      run.providerDeploymentId = String(project.providerDeploymentId || run.providerDeploymentId || "");
      if (remoteStatus !== previousStatus && remote?.providerStatus) {
        run.logs.push({
          time: new Date(),
          level: remoteStatus === "failed" ? "error" : "info",
          message: `==> حالة الاستعادة لدى ${provider}: ${String(remote.providerStatus).slice(0, 120)}`,
        });
        previousStatus = remoteStatus;
      }

      if (remoteStatus === "success") {
        const health = await checkDeploymentHealth(provider, remote.domain || project.domain);
        addHealthCheckLog(run, health, "بعد الاستعادة");
        if (!health.ok) {
          run.status = "failed";
          run.error = `فشل فحص الموقع بعد الاستعادة: ${health.reason}`;
          run.completedAt = new Date();
          await run.save();
          await DeploymentProjectModel.findByIdAndUpdate(projectId, {
            status: "failed",
            providerStatus: "health_check_failed",
            providerLastCheckedAt: new Date(),
          });
          return;
        }
        run.status = "success";
        run.completedAt = new Date();
        run.buildDuration = Math.round((Date.now() - (run.startedAt?.getTime() || startedAt)) / 1000);
        run.logs.push({ time: new Date(), level: "success", message: "==> تأكد أن الإصدار المستعاد أصبح جاهزاً." });
        await run.save();
        await DeploymentProjectModel.findByIdAndUpdate(projectId, {
          status: "live",
          providerStatus: remote.providerStatus || "live",
          providerLastCheckedAt: new Date(),
          ...(remote.domain ? { domain: remote.domain } : {}),
          lastDeployAt: new Date(),
          $inc: { deployCount: 1 },
        });
        return;
      }

      if (remoteStatus === "failed" || remoteStatus === "suspended") {
        run.status = "failed";
        run.error = `أبلغ ${provider} بالحالة: ${remote.providerStatus || remoteStatus}`;
        run.completedAt = new Date();
        run.logs.push({ time: new Date(), level: "error", message: `==> ${run.error}` });
        await run.save();
        await DeploymentProjectModel.findByIdAndUpdate(projectId, {
          status: "failed",
          providerStatus: remote.providerStatus || remoteStatus,
          providerLastCheckedAt: new Date(),
        });
        return;
      }

      await DeploymentProjectModel.findByIdAndUpdate(projectId, {
        status: "deploying",
        providerStatus: remote.providerStatus || remoteStatus,
        providerLastCheckedAt: new Date(),
        ...(remote.domain ? { domain: remote.domain } : {}),
      });
      await run.save();
    } catch (error: any) {
      run.logs.push({
        time: new Date(),
        level: "warn",
        message: `تعذر التحقق من حالة الاستعادة لدى ${provider}: ${String(error?.message || error).slice(0, 180)}`,
      });
      await run.save();
    }
  }

  const [run, project] = await Promise.all([
    DeploymentRunModel.findById(runId),
    DeploymentProjectModel.findById(projectId),
  ]);
  if (run?.status === "deploying") {
    run.status = "failed";
    run.error = "انتهت مهلة التحقق من الاستعادة؛ تحقق من حالة المزود قبل إعادة المحاولة.";
    run.completedAt = new Date();
    run.logs.push({ time: new Date(), level: "error", message: `==> ${run.error}` });
    await run.save();
    if (project) {
      await DeploymentProjectModel.findByIdAndUpdate(projectId, {
        status: "failed",
        providerStatus: "rollback_check_timeout",
        providerLastCheckedAt: new Date(),
      });
    }
  }
}

/* ══════════════════════════════════════════════════════════════
   ROUTES
══════════════════════════════════════════════════════════════ */
export function registerDeploymentCloudRoutes(app: Express) {

  // ── Config info (tells frontend whether Vercel is available) ───────────────
  app.get("/api/deploy/config", (req: Request, res: Response) => {
    res.json({
      hasVercel: !!VERCEL_TOKEN,
      baseDomain: BASE_DOMAIN,
      mode: defaultDeploymentProvider(),
      providers: getDeploymentProvidersConfig(),
    });
  });

  // The browser sees connection/capacity state only. Provider credentials stay
  // server-side in Replit Secrets.
  app.get("/api/deploy/providers", (req: Request, res: Response) => {
    const user = (req as any).user;
    if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
    if (!DEPLOYMENT_MANAGEMENT_ROLES.includes(user.role)) return res.status(403).json({ message: "دورك لا يملك صلاحية الوصول إلى النشر السحابي" });
    res.json(getDeploymentProvidersConfig());
  });

  app.get("/api/deploy/providers/:provider/usage", (req: Request, res: Response) => {
    const user = (req as any).user;
    const provider = String(req.params.provider);
    if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
    if (!DEPLOYMENT_MANAGEMENT_ROLES.includes(user.role)) return res.status(403).json({ message: "دورك لا يملك صلاحية الوصول إلى النشر السحابي" });
    if (!isDeploymentProvider(provider)) return res.status(400).json({ message: "مزود غير مدعوم" });
    const snapshot = getCapacitySnapshot(provider);
    res.json({ provider, ...snapshot, checkedAt: new Date() });
  });

  // ── List projects ──────────────────────────────────────────────────────────
  app.get("/api/deploy/projects", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      if (!DEPLOYMENT_MANAGEMENT_ROLES.includes(user.role)) return res.status(403).json({ message: "دورك لا يملك صلاحية الوصول إلى النشر السحابي" });
      const isAdmin = ["admin", "manager"].includes(user.role);
      const filter = isAdmin ? {} : { ownerId: String(user._id) };
      const projects = await DeploymentProjectModel.find(filter).sort({ createdAt: -1 }).lean();
      res.json(projects.map(toPublicDeploymentProject));
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ── Get single project ─────────────────────────────────────────────────────
  app.get("/api/deploy/projects/:id", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      if (!DEPLOYMENT_MANAGEMENT_ROLES.includes(user.role)) return res.status(403).json({ message: "دورك لا يملك صلاحية الوصول إلى النشر السحابي" });
      const project = await DeploymentProjectModel.findById(req.params.id).lean();
      if (!project) return res.status(404).json({ message: "المشروع غير موجود" });
      if (!canManageDeployment(user, project) && String(project.ownerId) !== String(user._id)) {
        return res.status(403).json({ message: "لا تملك صلاحية الوصول إلى هذا المشروع" });
      }
      res.json(toPublicDeploymentProject(project));
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ── Create project ─────────────────────────────────────────────────────────
  app.post("/api/deploy/projects", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      if (!canManageDeployment(user)) return res.status(403).json({ message: "دورك لا يملك صلاحية إنشاء أو نشر المشاريع" });
      const {
        name, description, githubOwner, githubRepo, githubBranch, githubToken,
        githubRepoId, buildCommand, startCommand, outputDir, nodeVersion,
        envVars, plan, region, serviceType, provider, capacityLimitGb, logoUrl,
      } = req.body;

      if (!name || !githubOwner || !githubRepo) {
        return res.status(400).json({ message: "name, githubOwner, githubRepo مطلوبة" });
      }

      let baseSlug = slugify(name);
      let slug = baseSlug;
      let suffix = 1;
      while (await DeploymentProjectModel.exists({ slug })) {
        slug = `${baseSlug}-${suffix++}`;
      }

      let framework = "Node.js";
      const storedToken = githubToken || (user as any).githubDeployToken || "";
      const activeToken = storedToken || getManagedGitHubToken();
      if (activeToken) {
        try {
          const tree = await githubFetch(
            `/repos/${githubOwner}/${githubRepo}/git/trees/${githubBranch || "main"}`,
            activeToken
          );
          const files = (tree.tree || []).map((f: any) => f.path);
          framework = detectFramework(files);
        } catch {}
      }

      const selectedProvider: DeploymentProvider = provider || defaultDeploymentProvider();
      if (!isDeploymentProvider(selectedProvider)) return res.status(400).json({ message: "مزود النشر غير صالح" });
      try {
        assertProviderReady(selectedProvider);
      } catch (providerError: any) {
        return res.status(409).json({ message: providerError.message });
      }
      const domain = selectedProvider === "vercel"
        ? `${slug}.vercel.app`
        : "";

      const project = await DeploymentProjectModel.create({
        name, description, githubOwner, githubRepo,
        githubBranch: githubBranch || "main",
        githubRepoId: githubRepoId || "",
        buildCommand: buildCommand || "npm run build",
        startCommand: startCommand || "npm start",
        outputDir: outputDir || "dist",
        nodeVersion: nodeVersion || "20",
        framework,
        envVars: mergeEnvironmentVariables([], envVars || []),
        plan: plan || "starter",
        region: region || "me-1",
        serviceType: serviceType || "web",
        slug,
        domain,
        ownerId: String(user._id),
        ownerName: user.fullName || user.username,
        avatarColor: randomColor(),
        logoUrl: sanitizeLogoUrl(logoUrl),
        status: "idle",
        provider: selectedProvider,
        capacityLimitGb: Number(capacityLimitGb) > 0 ? Number(capacityLimitGb) : 5,
        capacityState: selectedProvider === "simulation" ? "not_applicable" : "unknown",
        isSimulated: selectedProvider === "simulation",
      });

      await auditDeploymentAction(req, user, "create_deployment_project", project, { selectedProvider });
      res.json(toPublicDeploymentProject(project));
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ── Update project ─────────────────────────────────────────────────────────
  app.put("/api/deploy/projects/:id", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      const existing = await DeploymentProjectModel.findById(req.params.id);
      if (!existing) return res.status(404).json({ message: "المشروع غير موجود" });
      if (!canManageDeployment(user, existing)) return res.status(403).json({ message: "لا تملك صلاحية تعديل هذا المشروع" });
      if (req.body?.customDomain !== undefined && !isRealDeployment(existing)) {
        return res.status(409).json({ message: "لا يمكن ربط نطاق عام بوضع المحاكاة." });
      }
      const { name, description, githubBranch, buildCommand,
              startCommand, outputDir, nodeVersion, envVars, autoDeploy, plan, region, customDomain, logoUrl, documentation, capacityLimitGb } = req.body;
      const safeLogoUrl = logoUrl === undefined ? undefined : sanitizeLogoUrl(logoUrl);
      if (logoUrl && !safeLogoUrl) return res.status(400).json({ message: "رابط الشعار غير صالح" });
      const updateFields: any = {
        name, description, githubBranch, buildCommand,
        startCommand, outputDir, nodeVersion, autoDeploy, plan, region, customDomain, logoUrl: safeLogoUrl, documentation,
        ...(Array.isArray(envVars) ? { envVars: mergeEnvironmentVariables(existing.envVars || [], envVars) } : {}),
        ...(Number(capacityLimitGb) > 0 ? { capacityLimitGb: Number(capacityLimitGb) } : {}),
      };
      for (const key of Object.keys(updateFields)) {
        if (updateFields[key] === undefined) delete updateFields[key];
      }
      const project = await DeploymentProjectModel.findByIdAndUpdate(
        req.params.id,
        updateFields,
        { new: true }
      );
      if (project?.provider === "vercel" && project.vercelProjectId && customDomain && VERCEL_TOKEN) {
        try {
          await vercelFetch(`/v10/projects/${project.vercelProjectId}/domains`, "POST", { name: String(customDomain).trim().toLowerCase() });
        } catch (domainError: any) {
          // Keep the saved domain visible so the user can fix DNS/provider
          // verification without losing the requested value.
          console.warn("[DeployCloud] custom domain is pending provider verification:", domainError?.message || domainError);
        }
      }
      await auditDeploymentAction(req, user, "update_deployment_project", project, { fieldsUpdated: Object.keys(req.body || {}).filter(key => key !== "githubToken" && key !== "envVars") });
      res.json(toPublicDeploymentProject(project));
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ── Delete project ─────────────────────────────────────────────────────────
  app.delete("/api/deploy/projects/:id", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      const project = await DeploymentProjectModel.findById(req.params.id).lean() as any;
      if (!project) return res.status(404).json({ message: "المشروع غير موجود" });
      if (!canManageDeployment(user, project)) return res.status(403).json({ message: "لا تملك صلاحية حذف هذا المشروع" });

      // Delete from Vercel too if applicable
      if (project?.vercelProjectId && VERCEL_TOKEN) {
        try {
          await vercelFetch(`/v9/projects/${project.vercelProjectId}`, "DELETE");
        } catch {}
      }
      const provider = (project.provider || defaultDeploymentProvider()) as DeploymentProvider;
      if (provider === "railway" || provider === "render") {
        await deleteManagedService(provider, project);
      }

      await DeploymentProjectModel.findByIdAndDelete(req.params.id);
      await DeploymentRunModel.deleteMany({ projectId: req.params.id });
      await auditDeploymentAction(req, user, "delete_deployment_project", project);
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ── Trigger deployment ─────────────────────────────────────────────────────
  app.post("/api/deploy/projects/:id/deploy", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });

      const project = await DeploymentProjectModel.findById(req.params.id);
      if (!project) return res.status(404).json({ message: "المشروع غير موجود" });
      if (!canManageDeployment(user, project)) return res.status(403).json({ message: "لا تملك صلاحية نشر هذا المشروع" });
      if (["building", "deploying"].includes(project.status)) {
        return res.status(409).json({ message: "يوجد نشر جارٍ بالفعل" });
      }
      const provider = (project.provider || defaultDeploymentProvider()) as DeploymentProvider;
      if (!isDeploymentProvider(provider)) return res.status(400).json({ message: "مزود النشر غير صالح" });
      try {
        assertProviderReady(provider);
      } catch (providerError: any) {
        return res.status(409).json({ message: providerError.message });
      }
      if (provider === "railway" || provider === "render") {
        const capacity = getCapacitySnapshot(provider);
        await DeploymentProjectModel.findByIdAndUpdate(project._id, {
          capacityState: capacity.state,
          capacityCheckedAt: new Date(),
        });
        if (!capacity.confirmed || capacity.state === "exceeded") {
          return res.status(409).json({ message: `${capacity.message} لم يبدأ النشر.` });
        }
      }

      let commitSha = "", commitMsg = "";
      const activeToken = (user as any).githubDeployToken || getManagedGitHubToken();
      if (activeToken) {
        try {
          const commit = await githubFetch(
            `/repos/${project.githubOwner}/${project.githubRepo}/commits/${project.githubBranch}`,
            activeToken
          );
          commitSha = commit.sha || "";
          commitMsg = commit.commit?.message?.split("\n")[0] || "";
        } catch {}
      }

      const run = await DeploymentRunModel.create({
        projectId: project._id,
        projectSlug: project.slug,
        projectName: project.name,
        status: "queued",
        triggeredBy: user.username || "employee",
        commitSha,
        commitMsg,
        branch: project.githubBranch,
        logs: [{ time: new Date(), level: "info", message: "==> في الطابور..." }],
        startedAt: null,
        completedAt: null,
        provider,
        isSimulated: provider === "simulation",
      });

      await auditDeploymentAction(req, user, "trigger_deployment", project, { runId: String(run._id), provider });
      res.json({
        runId: run._id,
        message: provider === "simulation" ? "بدأت محاكاة فقط؛ لم يتم النشر خارجياً." : "بدأ النشر عبر المزود المحدد.",
        mode: provider,
        isSimulated: provider === "simulation",
      });

      // Choose deployment method
      const deployFn = provider === "railway" || provider === "render"
        ? deployViaManagedProvider
        : provider === "vercel"
          ? deployViaVercel
          : simulateDeploy;
      deployFn(run, project).catch(async (err) => {
        run.status = "failed";
        run.error = err.message;
        run.completedAt = new Date();
        run.logs.push({ time: new Date(), level: "error", message: `خطأ غير متوقع: ${err.message}` });
        await run.save();
        await DeploymentProjectModel.findByIdAndUpdate(project._id, { status: "failed" });
        await notifyDeploymentFailure(project, run, String(err?.message || err));
      });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ── Get deployment runs for project ───────────────────────────────────────
  app.get("/api/deploy/projects/:id/runs", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      if (!DEPLOYMENT_MANAGEMENT_ROLES.includes(user.role)) return res.status(403).json({ message: "دورك لا يملك صلاحية الوصول إلى النشر السحابي" });
      const project = await DeploymentProjectModel.findById(req.params.id).lean();
      if (!project) return res.status(404).json({ message: "المشروع غير موجود" });
      if (!canManageDeployment(user, project) && String(project.ownerId) !== String(user._id)) {
        return res.status(403).json({ message: "لا تملك صلاحية الوصول إلى سجلات المشروع" });
      }
      const runs = await DeploymentRunModel.find({ projectId: req.params.id })
        .sort({ createdAt: -1 }).limit(20).lean();
      res.json(runs);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ── List verified provider versions available for rollback ────────────────
  app.get("/api/deploy/projects/:id/rollback-candidates", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      if (!DEPLOYMENT_MANAGEMENT_ROLES.includes(user.role)) return res.status(403).json({ message: "دورك لا يملك صلاحية الوصول إلى النشر السحابي" });
      const project = await DeploymentProjectModel.findById(req.params.id).lean() as any;
      if (!project) return res.status(404).json({ message: "المشروع غير موجود" });
      if (!canManageDeployment(user, project) && String(project.ownerId) !== String(user._id)) {
        return res.status(403).json({ message: "لا تملك صلاحية الوصول إلى إصدارات هذا المشروع" });
      }
      if (!isRealDeployment(project)) return res.status(409).json({ message: "لا تتوفر استعادة في وضع المحاكاة." });
      if (project.status !== "failed") return res.status(409).json({ message: "تظهر الإصدارات السابقة بعد فشل نشر حقيقي فقط." });
      const provider = (project.provider || defaultDeploymentProvider()) as DeploymentProvider;
      assertProviderReady(provider);
      const candidates = provider === "vercel"
        ? await listVercelRollbackCandidates(project)
        : await listManagedRollbackCandidates(provider, project);
      res.json({ provider, candidates });
    } catch (e: any) {
      res.status(502).json({ message: `تعذر تحميل الإصدارات السابقة: ${e.message}` });
    }
  });

  // ── Explicitly confirmed rollback after a failed real deployment ──────────
  app.post("/api/deploy/projects/:id/rollback", async (req: Request, res: Response) => {
    let run: any = null;
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      const project = await DeploymentProjectModel.findById(req.params.id);
      if (!project) return res.status(404).json({ message: "المشروع غير موجود" });
      if (!canManageDeployment(user, project)) return res.status(403).json({ message: "لا تملك صلاحية استعادة هذا المشروع" });
      if (!isRealDeployment(project)) return res.status(409).json({ message: "لا يمكن استعادة إصدار في وضع المحاكاة." });
      if (req.body?.confirm !== true) return res.status(400).json({ message: "تأكيد الاستعادة مطلوب." });
      if (project.status !== "failed") return res.status(409).json({ message: "لا تتاح الاستعادة من هذه الشاشة إلا بعد فشل نشر حقيقي." });

      const provider = (project.provider || defaultDeploymentProvider()) as DeploymentProvider;
      if (!isDeploymentProvider(provider)) return res.status(400).json({ message: "مزود النشر غير صالح" });
      assertProviderReady(provider);
      const deploymentId = String(req.body?.deploymentId || "").trim();
      if (!deploymentId) return res.status(400).json({ message: "اختر إصداراً صالحاً للاستعادة." });

      const candidates = provider === "vercel"
        ? await listVercelRollbackCandidates(project)
        : await listManagedRollbackCandidates(provider, project);
      const target = candidates.find((candidate: any) => candidate.id === deploymentId);
      if (!target) return res.status(409).json({ message: "الإصدار لم يعد متاحاً للاستعادة؛ حدّث القائمة واختر إصداراً آخر." });

      run = await DeploymentRunModel.create({
        projectId: project._id,
        projectSlug: project.slug,
        projectName: project.name,
        status: "queued",
        triggeredBy: user.username || "employee",
        commitMsg: target.commitMessage || "استعادة إصدار سابق",
        branch: project.githubBranch,
        logs: [{ time: new Date(), level: "info", message: `==> طلب استعادة إصدار ${deploymentId} عبر ${provider}.` }],
        startedAt: new Date(),
        provider,
        providerDeploymentId: deploymentId,
      });

      let nextProviderDeploymentId = deploymentId;
      let providerStatus = "rollback_applied";
      let nextStatus = "live";
      let domain = project.domain || "";
      if (provider === "vercel") {
        await rollbackVercelDeployment(project, deploymentId);
        const targetHost = String(target.url || "").replace(/^https?:\/\//, "").split("/")[0];
        if (targetHost) domain = targetHost;
        const health = await checkDeploymentHealth("vercel", target.url || domain);
        addHealthCheckLog(run, health, "بعد الاستعادة");
        await run.save();
        if (!health.ok) {
          const error: any = new Error(`فشل فحص الموقع بعد الاستعادة: ${health.reason}`);
          error.code = "health_check_failed";
          throw error;
        }
      } else {
        const rollback = await rollbackManagedDeployment(provider, project, deploymentId);
        nextProviderDeploymentId = rollback.providerDeploymentId;
        providerStatus = rollback.providerStatus || rollback.status;
        nextStatus = rollback.status === "success" ? "live" : "deploying";
      }

      run.status = nextStatus === "live" ? "success" : "deploying";
      run.providerDeploymentId = nextProviderDeploymentId;
      run.completedAt = nextStatus === "live" ? new Date() : null;
      run.logs.push({
        time: new Date(),
        level: nextStatus === "live" ? "success" : "info",
        message: nextStatus === "live" ? "==> تم طلب الاستعادة بنجاح من المزود." : "==> بدأت الاستعادة؛ جارٍ التحقق من جاهزية الإصدار.",
      });
      await run.save();

      const update: any = {
        status: nextStatus,
        providerStatus,
        providerLastCheckedAt: new Date(),
        lastDeployAt: nextStatus === "live" ? new Date() : project.lastDeployAt,
        ...(domain ? { domain } : {}),
        ...(provider === "vercel" ? { vercelDeploymentId: deploymentId } : { providerDeploymentId: nextProviderDeploymentId }),
        ...(nextStatus === "live" ? { $inc: { deployCount: 1 } } : {}),
      };
      const updatedProject = await DeploymentProjectModel.findByIdAndUpdate(project._id, update, { new: true }).lean();
      await auditDeploymentAction(req, user, "rollback_deployment", project, {
        provider,
        targetDeploymentId: deploymentId,
        runId: String(run._id),
      });

      if (nextStatus !== "live") monitorManagedRollback(String(run._id), String(project._id), provider);
      res.status(nextStatus === "live" ? 200 : 202).json({
        runId: String(run._id),
        status: run.status,
        project: toPublicDeploymentProject(updatedProject),
      });
    } catch (e: any) {
      if (run) {
        run.status = "failed";
        run.error = String(e?.message || e);
        run.completedAt = new Date();
        run.logs.push({ time: new Date(), level: "error", message: `==> فشلت الاستعادة: ${run.error}` });
        await run.save().catch(() => {});
      }
      res.status(502).json({ message: `تعذرت استعادة الإصدار: ${e.message}`, runId: run ? String(run._id) : undefined });
    }
  });

  // ── Get single run logs ────────────────────────────────────────────────────
  app.get("/api/deploy/runs/:runId", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      if (!DEPLOYMENT_MANAGEMENT_ROLES.includes(user.role)) return res.status(403).json({ message: "دورك لا يملك صلاحية الوصول إلى النشر السحابي" });
      const run = await DeploymentRunModel.findById(req.params.runId).lean();
      if (!run) return res.status(404).json({ message: "النشر غير موجود" });
      const project = await DeploymentProjectModel.findById(run.projectId).lean();
      if (!project || (!canManageDeployment(user, project) && String(project.ownerId) !== String(user._id))) {
        return res.status(403).json({ message: "لا تملك صلاحية الوصول إلى سجل النشر" });
      }
      res.json(run);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ── Cancel deployment ─────────────────────────────────────────────────────
  app.post("/api/deploy/runs/:runId/cancel", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      const run = await DeploymentRunModel.findById(req.params.runId);
      if (!run) return res.status(404).json({ message: "النشر غير موجود" });
      const project = await DeploymentProjectModel.findById(run.projectId);
      if (!project || !canManageDeployment(user, project)) return res.status(403).json({ message: "لا تملك صلاحية إلغاء هذا النشر" });
      run.status = "cancelled";
      run.completedAt = new Date();
      run.logs.push({ time: new Date(), level: "info", message: "==> تم الإلغاء من قِبل المستخدم" });
      await run.save();
      await DeploymentProjectModel.findByIdAndUpdate(run.projectId, { status: "idle" });
      await auditDeploymentAction(req, user, "cancel_deployment", project, { runId: String(run._id) });
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ── Refresh external provider state and logs ────────────────────────────────
  app.post("/api/deploy/projects/:id/refresh", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      if (!DEPLOYMENT_MANAGEMENT_ROLES.includes(user.role)) return res.status(403).json({ message: "دورك لا يملك صلاحية الوصول إلى النشر السحابي" });
      const project = await DeploymentProjectModel.findById(req.params.id);
      if (!project) return res.status(404).json({ message: "المشروع غير موجود" });
      if (!canManageDeployment(user, project) && String(project.ownerId) !== String(user._id)) {
        return res.status(403).json({ message: "لا تملك صلاحية مراقبة هذا المشروع" });
      }
      const provider = (project.provider || defaultDeploymentProvider()) as DeploymentProvider;
      const capacity = getCapacitySnapshot(provider);
      let remote: any = null;
      if (provider === "railway" || provider === "render") {
        remote = await getManagedDeployment(provider, project);
      }
      const nextStatus = remote?.status === "success" ? "live"
        : remote?.status === "failed" ? "failed"
          : remote?.status === "suspended" ? "suspended"
            : project.status;
      const updated = await DeploymentProjectModel.findByIdAndUpdate(project._id, {
        status: nextStatus,
        ...(remote?.domain ? { domain: remote.domain } : {}),
        ...(remote?.providerStatus ? { providerStatus: remote.providerStatus } : {}),
        providerLastCheckedAt: new Date(),
        capacityState: capacity.state,
        capacityCheckedAt: new Date(),
      }, { new: true }).lean();
      await auditDeploymentAction(req, user, "refresh_deployment_provider", project, { provider, capacityState: capacity.state });
      res.json({ project: toPublicDeploymentProject(updated), provider, capacity, logs: remote?.logs || [] });
    } catch (e: any) { res.status(502).json({ message: `تعذر تحديث حالة المزود: ${e.message}` }); }
  });

  // ── Stop a managed service without deleting its deployment history ─────────
  app.post("/api/deploy/projects/:id/stop", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      const project = await DeploymentProjectModel.findById(req.params.id);
      if (!project) return res.status(404).json({ message: "المشروع غير موجود" });
      if (!canManageDeployment(user, project)) return res.status(403).json({ message: "لا تملك صلاحية إيقاف هذه الخدمة" });
      const provider = (project.provider || defaultDeploymentProvider()) as DeploymentProvider;
      if (provider === "railway" || provider === "render") await stopManagedService(provider, project);
      await DeploymentProjectModel.findByIdAndUpdate(project._id, {
        status: "suspended",
        providerStatus: "suspended",
        providerLastCheckedAt: new Date(),
      });
      await auditDeploymentAction(req, user, "stop_deployment_service", project, { provider });
      res.json({ ok: true, status: "suspended" });
    } catch (e: any) { res.status(502).json({ message: `تعذر إيقاف الخدمة: ${e.message}` }); }
  });

  // Retry deliberately delegates to the guarded deploy route. HTTP 307
  // preserves the POST body/method and therefore retains all capacity checks.
  app.post("/api/deploy/projects/:id/retry", (req: Request, res: Response) => {
    res.redirect(307, `/api/deploy/projects/${req.params.id}/deploy`);
  });

  // ── GitHub: list repos ─────────────────────────────────────────────────────
  app.post("/api/deploy/github/repos", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      if (!DEPLOYMENT_MANAGEMENT_ROLES.includes(user.role)) return res.status(403).json({ message: "دورك لا يملك صلاحية استخدام GitHub للنشر" });
      const token = resolveGitHubToken(req, req.body.token);
      if (!token) return res.status(400).json({ message: "token مطلوب" });
      const repos = await githubFetch("/user/repos?sort=updated&per_page=100&type=all", token);
      res.json(repos.map((r: any) => ({
        id: r.id,
        name: r.name,
        full_name: r.full_name,
        private: r.private,
        description: r.description,
        language: r.language,
        default_branch: r.default_branch,
        updated_at: r.updated_at,
        html_url: r.html_url,
        stargazers_count: r.stargazers_count,
      })));
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ── GitHub: list branches ──────────────────────────────────────────────────
  app.post("/api/deploy/github/branches", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      if (!DEPLOYMENT_MANAGEMENT_ROLES.includes(user.role)) return res.status(403).json({ message: "دورك لا يملك صلاحية استخدام GitHub للنشر" });
      const { owner, repo } = req.body;
      const token = resolveGitHubToken(req, req.body.token);
      if (!token || !owner || !repo) return res.status(400).json({ message: "token, owner, repo مطلوبة" });
      const branches = await githubFetch(`/repos/${owner}/${repo}/branches`, token);
      res.json(branches.map((b: any) => ({ name: b.name, sha: b.commit?.sha })));
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ── GitHub: get user info ──────────────────────────────────────────────────
  app.post("/api/deploy/github/user", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      if (!DEPLOYMENT_MANAGEMENT_ROLES.includes(user.role)) return res.status(403).json({ message: "دورك لا يملك صلاحية استخدام GitHub للنشر" });
      const token = resolveGitHubToken(req, req.body.token);
      if (!token) return res.status(400).json({ message: "token مطلوب" });
      const ghUser = await githubFetch("/user", token);
      res.json({ login: ghUser.login, avatar_url: ghUser.avatar_url, name: ghUser.name });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ── AI: analyze deployment error ───────────────────────────────────────────
  app.post("/api/deploy/ai/analyze", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      if (!DEPLOYMENT_MANAGEMENT_ROLES.includes(user.role)) return res.status(403).json({ message: "دورك لا يملك صلاحية النشر السحابي" });
      const { logs, framework, buildCommand, errorMessage, question } = req.body;
      if (!logs && !errorMessage) return res.status(400).json({ message: "logs أو errorMessage مطلوب" });

      const { client: ai, model } = getAIClient();
      const logText = Array.isArray(logs)
        ? logs.map((l: any) => `[${l.level?.toUpperCase()}] ${l.message}`).join("\n")
        : (logs || "");

      const prompt = question
        ? `${question}\n\nسياق النشر:\nFramework: ${framework || "غير محدد"}\nبناء: ${buildCommand || "npm run build"}\nسجلات:\n${logText}`
        : `أنت خبير DevOps في QIROX Deployment Cloud. حلّل خطأ النشر التالي وقدم الحل بالعربية بوضوح ودقة.

Framework: ${framework || "غير محدد"}
Build Command: ${buildCommand || "npm run build"}
الخطأ: ${errorMessage || "انظر السجلات"}

السجلات:
${logText}

اذكر:
1. تشخيص دقيق للمشكلة
2. الحل خطوة بخطوة مع أوامر محددة
3. كيفية تجنب هذا الخطأ مستقبلاً`;

      const completion = await ai.chat.completions.create({
        model,
        messages: [
          { role: "system", content: "أنت خبير DevOps ومهندس نشر متخصص في تحليل مشاكل البناء والنشر. تجيب بالعربية بشكل منظم وعملي. لا تكتب أي جملة بالصينية أو اليابانية." },
          { role: "user", content: prompt },
        ],
        max_tokens: 1500,
        temperature: 0.3,
      });

      const suggestion = completion.choices[0]?.message?.content || "تعذّر التحليل";
      if (req.body.runId) {
        await DeploymentRunModel.findByIdAndUpdate(req.body.runId, { aiFixSuggestion: suggestion });
      }
      res.json({ suggestion });
    } catch (e: any) {
      console.error("[DeployCloud AI]", e.message);
      res.status(500).json({ message: e.message });
    }
  });

  // ── AI: generate project documentation ─────────────────────────────────────
  app.post("/api/deploy/projects/:id/generate-docs", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      if (!DEPLOYMENT_MANAGEMENT_ROLES.includes(user.role)) return res.status(403).json({ message: "دورك لا يملك صلاحية النشر السحابي" });
      const project = await DeploymentProjectModel.findById(req.params.id).lean() as any;
      if (!project) return res.status(404).json({ message: "المشروع غير موجود" });
      if (!canManageDeployment(user, project) && String(project.ownerId) !== String(user._id)) return res.status(403).json({ message: "لا تملك صلاحية هذا المشروع" });

      const { client: ai, model } = getAIClient();

      const prompt = `أنت خبير توثيق برمجي. اكتب توثيقاً احترافياً شاملاً لمشروع ${project.name} بالعربية.

معلومات المشروع:
- الاسم: ${project.name}
- الوصف: ${project.description || "مشروع ويب"}
- الإطار: ${project.framework || "Node.js"}
- نوع الخدمة: ${project.serviceType || "web"}
- أمر البناء: ${project.buildCommand || "npm run build"}
- أمر التشغيل: ${project.startCommand || "npm start"}
- مجلد الإخراج: ${project.outputDir || "dist"}
- إصدار Node.js: ${project.nodeVersion || "20"}
- المستودع: ${project.githubOwner}/${project.githubRepo}
- الفرع: ${project.githubBranch || "main"}

اكتب التوثيق بتنسيق Markdown يشمل:
# نظرة عامة
## متطلبات التشغيل
## التثبيت والإعداد
## أوامر مهمة
## هيكل المشروع
## النشر والاستضافة
## ملاحظات للمطورين

اجعله مفيداً وعملياً ومحدداً لهذا المشروع. لا تكتب أي جملة بالصينية أو اليابانية.`;

      const completion = await ai.chat.completions.create({
        model,
        messages: [
          { role: "system", content: "أنت خبير توثيق برمجي متخصص. تكتب توثيقاً احترافياً واضحاً بالعربية. لا تكتب أي جملة بالصينية أو اليابانية." },
          { role: "user", content: prompt },
        ],
        max_tokens: 2000,
        temperature: 0.4,
      });

      const documentation = completion.choices[0]?.message?.content || "";
      await DeploymentProjectModel.findByIdAndUpdate(project._id, { documentation });
      res.json({ documentation });
    } catch (e: any) {
      console.error("[DeployCloud Docs]", e.message);
      res.status(500).json({ message: e.message });
    }
  });

  // ── Update project logo ─────────────────────────────────────────────────────
  app.patch("/api/deploy/projects/:id/logo", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      if (!DEPLOYMENT_MANAGEMENT_ROLES.includes(user.role)) return res.status(403).json({ message: "دورك لا يملك صلاحية النشر السحابي" });
      const { logoUrl } = req.body;
      const existing = await DeploymentProjectModel.findById(req.params.id);
      if (!existing) return res.status(404).json({ message: "المشروع غير موجود" });
      if (!canManageDeployment(user, existing)) return res.status(403).json({ message: "لا تملك صلاحية تعديل هذا المشروع" });
      const project = await DeploymentProjectModel.findByIdAndUpdate(
        req.params.id, { logoUrl }, { new: true }
      );
      if (!project) return res.status(404).json({ message: "المشروع غير موجود" });
      // Regenerate deploy page with new logo
      if ((project as any).isSimulated) {
        const html = generateDeployPage(project.toObject());
        saveDeployPage((project as any).slug, html);
      }
      res.json({ ok: true, logoUrl });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ── Stats ──────────────────────────────────────────────────────────────────
  app.get("/api/deploy/stats", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      if (!DEPLOYMENT_MANAGEMENT_ROLES.includes(user.role)) return res.status(403).json({ message: "دورك لا يملك صلاحية النشر السحابي" });
      const isAdmin = ["admin", "manager"].includes(user.role);
      const filter = isAdmin ? {} : { ownerId: String(user._id) };
      const [totalProjects, liveProjects, failedProjects, totalRuns, recentRuns] = await Promise.all([
        DeploymentProjectModel.countDocuments(filter),
        DeploymentProjectModel.countDocuments({ ...filter, status: "live" }),
        DeploymentProjectModel.countDocuments({ ...filter, status: "failed" }),
        DeploymentRunModel.countDocuments({}),
        DeploymentRunModel.find(isAdmin ? {} : {
          projectId: { $in: (await DeploymentProjectModel.find(filter).select("_id")).map(p => p._id) }
        }).sort({ createdAt: -1 }).limit(5).lean(),
      ]);
      res.json({ totalProjects, liveProjects, failedProjects, totalRuns, recentRuns, mode: VERCEL_TOKEN ? "vercel" : "simulation" });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ── GitHub OAuth: availability check ──────────────────────────────────────
  const GITHUB_OAUTH_ROLES = [...DEPLOYMENT_MANAGEMENT_ROLES, "owner", "cto"];
  const safeGitHubReturnPath = (value: unknown) => {
    const candidate = String(value || "");
    return /^\/(?![\/\\])/.test(candidate) && !/[\u0000-\u001f\u007f]/.test(candidate)
      ? candidate.slice(0, 500)
      : "/employee/deployment-cloud";
  };
  app.get("/api/deploy/github/oauth/available", (req: Request, res: Response) => {
    const user = (req as any).user;
    if (!user) return res.status(401).json({ available: false });
    if (!GITHUB_OAUTH_ROLES.includes(user.role)) return res.status(403).json({ available: false, message: "دورك لا يملك صلاحية استخدام GitHub للنشر" });
    const hasOAuth = !!(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);
    const hasSystemToken = !!getManagedGitHubToken();
    res.json({ available: hasOAuth, hasSystemToken });
  });

  // ── GitHub OAuth: start ────────────────────────────────────────────────────
  app.get("/api/deploy/github/oauth/start", (req: Request, res: Response) => {
    const user = (req as any).user;
    if (!user) return res.redirect("/login");
    if (!GITHUB_OAUTH_ROLES.includes(user.role)) return res.status(403).send("لا تملك صلاحية استخدام GitHub للنشر");
    const clientId = process.env.GITHUB_CLIENT_ID;
    if (!clientId || !process.env.GITHUB_CLIENT_SECRET) return res.redirect("/employee/deployment-cloud?oauth=no_config");
    const siteUrl = process.env.EMAIL_SITE_URL || `https://${req.hostname}`;
    const state = crypto.randomBytes(32).toString("hex");
    const session = (req as any).session;
    if (!session) return res.status(500).send("تعذر بدء اتصال GitHub الآمن");
    session.githubOAuthState = state;
    session.githubOAuthStateCreatedAt = Date.now();
    session.githubOAuthReturnTo = safeGitHubReturnPath(req.query.returnTo);
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: `${siteUrl}/api/deploy/github/oauth/callback`,
      scope: "repo user:email",
      state,
    });
    session.save((error: any) => {
      if (error) return res.status(500).send("تعذر بدء اتصال GitHub الآمن");
      res.redirect(`https://github.com/login/oauth/authorize?${params}`);
    });
  });

  // ── GitHub OAuth: callback ─────────────────────────────────────────────────
  app.get("/api/deploy/github/oauth/callback", async (req: Request, res: Response) => {
    const user = (req as any).user;
    if (!user || !GITHUB_OAUTH_ROLES.includes(user.role)) {
      return res.redirect("/login");
    }
    const session = (req as any).session;
    const returnTo = safeGitHubReturnPath(session?.githubOAuthReturnTo);
    const expectedState = String(session?.githubOAuthState || "");
    const actualState = String(req.query.state || "");
    const stateCreatedAt = Number(session?.githubOAuthStateCreatedAt || 0);
    if (session) {
      delete session.githubOAuthState;
      delete session.githubOAuthStateCreatedAt;
      delete session.githubOAuthReturnTo;
    }
    const stateMatches = expectedState.length === actualState.length
      && expectedState.length >= 32
      && crypto.timingSafeEqual(Buffer.from(expectedState), Buffer.from(actualState));
    if (!stateMatches || !stateCreatedAt || Date.now() - stateCreatedAt > 10 * 60 * 1000) {
      return res.redirect(`${returnTo}${returnTo.includes("?") ? "&" : "?"}oauth=state_error`);
    }
    const { code } = req.query;
    const clientId = process.env.GITHUB_CLIENT_ID;
    const clientSecret = process.env.GITHUB_CLIENT_SECRET;
    if (!code || !clientId || !clientSecret) return res.redirect(`${returnTo}${returnTo.includes("?") ? "&" : "?"}oauth=error`);
    try {
      const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
      });
      const tokenData = await tokenRes.json();
      const accessToken = tokenData.access_token;
      const scopes = String(tokenData.scope || "").split(/[,\s]+/).filter(Boolean);
      if (!tokenRes.ok || !accessToken || !scopes.includes("repo")) {
        return res.redirect(`${returnTo}${returnTo.includes("?") ? "&" : "?"}oauth=error`);
      }
      const encryptedToken = encryptGitHubToken(String(accessToken));
      if (session) session.githubDeployToken = encryptedToken;
      try {
        const { UserModel } = await import("./models");
        await UserModel.findByIdAndUpdate(user._id, { githubDeployToken: encryptedToken });
      } catch {}
      res.redirect(`${returnTo}${returnTo.includes("?") ? "&" : "?"}oauth=success`);
    } catch {
      res.redirect(`${returnTo}${returnTo.includes("?") ? "&" : "?"}oauth=error`);
    }
  });

  // ── GitHub OAuth: connection status ───────────────────────────────────────
  app.get("/api/deploy/github/oauth/status", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ connected: false });
      if (!GITHUB_OAUTH_ROLES.includes(user.role)) return res.status(403).json({ connected: false, message: "دورك لا يملك صلاحية استخدام GitHub للنشر" });
      const token = resolveGitHubToken(req);
      if (!token) return res.json({ connected: false });
      const ghUser = await githubFetch("/user", token);
      // Do not expose OAuth/PAT values to the browser. All GitHub endpoints
      // can resolve the session/user/managed token server-side.
      res.json({ connected: true, login: ghUser.login, avatar_url: ghUser.avatar_url, name: ghUser.name });
    } catch {
      res.json({ connected: false });
    }
  });

  // ── GitHub OAuth: disconnect ───────────────────────────────────────────────
  app.post("/api/deploy/github/oauth/disconnect", async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول" });
      if (!GITHUB_OAUTH_ROLES.includes(user.role)) return res.status(403).json({ message: "دورك لا يملك صلاحية استخدام GitHub للنشر" });
      if ((req as any).session) (req as any).session.githubDeployToken = undefined;
      try {
        const { UserModel } = await import("./models");
        await UserModel.findByIdAndUpdate(user._id, { $unset: { githubDeployToken: 1 } });
      } catch {}
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ── DNS setup guide ─────────────────────────────────────────────────────────
  app.get("/api/deploy/dns-guide", (_req: Request, res: Response) => {
    const domain = BASE_DOMAIN;
    res.json({
      domain,
      steps: [
        {
          step: 1,
          title: "افتح cPanel → Zone Editor",
          detail: `سجّل دخولك على cPanel ثم افتح Zone Editor أو DNS Zone Editor`
        },
        {
          step: 2,
          title: "أضف سجل Wildcard CNAME",
          detail: `اضغط Add Record ثم اختر CNAME`,
          record: {
            type: "CNAME",
            name: `*.${domain}`,
            value: process.env.QIROX_CLOUD_DNS_TARGET || "qiroxstudio.online",
            ttl: "14400"
          }
        },
        {
          step: 3,
          title: "أو استخدم A Record إن لم يعمل CNAME",
          detail: `إذا كان مزوّد DNS لا يدعم wildcard CNAME، أضف A record`,
          record: {
            type: "A",
            name: `*.${domain}`,
            value: process.env.QIROX_CLOUD_DNS_TARGET || "سيظهر هنا عنوان الخادم العام بعد إعداد مزود النشر",
            ttl: "14400"
          }
        },
        {
          step: 4,
          title: "أضف الدومين في Render Dashboard",
           detail: `اذهب إلى مزود النشر → إعدادات الخدمة → Custom Domains → أضف *.${domain}`
        },
        {
          step: 5,
          title: "انتظر الانتشار",
          detail: "قد يستغرق من 10 دقائق إلى 48 ساعة حسب مزوّد DNS"
        }
      ]
    });
  });

  console.log("[DeploymentCloud] Routes registered");
}

/* ══════════════════════════════════════════════════════════════
   SUBDOMAIN MIDDLEWARE
   Intercepts [slug].qiroxstudio.online (or BASE_DOMAIN) requests
   and serves the deployed project page
══════════════════════════════════════════════════════════════ */

function generateDeployPage(project: any): string {
  const isLive = project.status === "live";
  const isFailed = project.status === "failed";
  const isBuilding = project.status === "building";
  const statusColor = isLive ? "#10b981" : isFailed ? "#ef4444" : isBuilding ? "#3b82f6" : "#6b7280";
  const statusLabel = isLive ? "مباشر الآن" : isFailed ? "فشل النشر" : isBuilding ? "يُبنى الآن..." : "في الانتظار";
  const deployedAt = project.lastDeployAt
    ? new Date(project.lastDeployAt).toLocaleDateString("ar-SA", { year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" })
    : "";
  const accentColor = project.avatarColor || "#6366f1";
  const logoHtml = project.logoUrl
    ? `<img src="${project.logoUrl}" alt="${project.name}" style="width:72px;height:72px;border-radius:18px;object-fit:cover;margin:0 auto 20px;display:block;box-shadow:0 8px 32px ${accentColor}44;" />`
    : `<div class="logo-icon" style="background:linear-gradient(135deg,${accentColor},${accentColor}99);">${(project.name || "Q").charAt(0).toUpperCase()}</div>`;

  const frameworkEmoji: Record<string,string> = {
    "Next.js":"⬛","Vite":"⚡","Nuxt.js":"💚","Astro":"🚀","Remix":"💿",
    "SvelteKit":"🧡","Angular":"🔴","Gatsby":"💜","Node.js":"🟢","Python":"🐍","Static":"📄",
  };
  const fwEmoji = frameworkEmoji[project.framework] || "🌐";

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${project.name} — Qirox Cloud</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;900&display=swap" rel="stylesheet">
  <style>
    *{margin:0;padding:0;box-sizing:border-box}
    :root{--bg:#0b1020;--card:#121a2e;--card2:#18233f;--border:rgba(148,163,184,.16);--text:#f0f4ff;--muted:rgba(226,232,240,.58);--accent:${accentColor}}
    body{background:var(--bg);color:var(--text);font-family:'Cairo',system-ui,sans-serif;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:20px;position:relative;overflow:hidden}
    body::before{content:'';position:fixed;inset:0;background:radial-gradient(ellipse 80% 60% at 50% -10%,${accentColor}18,transparent 70%);pointer-events:none}
    body::after{content:'';position:fixed;bottom:-20%;left:50%;transform:translateX(-50%);width:600px;height:400px;background:radial-gradient(ellipse,${accentColor}0c,transparent 70%);pointer-events:none}
    .grid-bg{position:fixed;inset:0;background-image:linear-gradient(rgba(255,255,255,.025) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.025) 1px,transparent 1px);background-size:40px 40px;pointer-events:none}
    .card{background:var(--card);border:1px solid var(--border);border-radius:28px;padding:44px 40px;max-width:540px;width:100%;text-align:center;box-shadow:0 40px 120px rgba(0,0,0,.7),0 0 0 1px rgba(255,255,255,.04);position:relative;overflow:hidden}
    .card::before{content:'';position:absolute;top:0;left:0;right:0;height:1px;background:linear-gradient(90deg,transparent,${accentColor}60,transparent)}
    .logo-icon{width:72px;height:72px;border-radius:20px;display:flex;align-items:center;justify-content:center;font-size:30px;font-weight:900;color:#fff;margin:0 auto 20px;box-shadow:0 8px 32px ${accentColor}44}
    .badge{display:inline-flex;align-items:center;gap:8px;padding:7px 16px;border-radius:99px;font-size:12px;font-weight:700;background:${statusColor}18;color:${statusColor};border:1px solid ${statusColor}35;margin-bottom:22px}
    .dot{width:8px;height:8px;border-radius:50%;background:${statusColor};${isLive?"animation:pulse 2s infinite;":""}}
    @keyframes pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.5;transform:scale(.85)}}
    h1{font-size:30px;font-weight:900;margin-bottom:8px;letter-spacing:-.5px;line-height:1.2}
    .desc{color:var(--muted);font-size:14px;line-height:1.75;margin-bottom:32px;max-width:380px;margin-inline:auto}
    .meta{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:28px}
    .meta-item{background:rgba(255,255,255,.035);border:1px solid var(--border);border-radius:14px;padding:14px 16px;text-align:right;transition:background .2s}
    .meta-item:hover{background:rgba(255,255,255,.055)}
    .meta-label{font-size:10px;color:var(--muted);font-weight:700;letter-spacing:.8px;text-transform:uppercase;margin-bottom:5px}
    .meta-value{font-size:13px;font-weight:700;color:var(--text)}
    .actions{display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-bottom:28px}
    .btn{display:inline-flex;align-items:center;gap:8px;color:#fff;text-decoration:none;padding:13px 24px;border-radius:14px;font-weight:800;font-size:13px;transition:all .2s}
    .btn-primary{background:linear-gradient(135deg,${accentColor},${accentColor}cc);box-shadow:0 4px 20px ${accentColor}44}
    .btn-primary:hover{transform:translateY(-1px);box-shadow:0 6px 28px ${accentColor}66}
    .btn-ghost{background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1)}
    .btn-ghost:hover{background:rgba(255,255,255,.1)}
    .footer{padding-top:22px;border-top:1px solid var(--border);display:flex;align-items:center;justify-content:center;gap:10px;color:var(--muted);font-size:12px}
    .footer a{color:${accentColor};text-decoration:none;font-weight:700}
    .fw-tag{display:inline-flex;align-items:center;gap:5px;font-size:11px;color:var(--muted);background:rgba(255,255,255,.04);border:1px solid var(--border);padding:3px 10px;border-radius:99px;margin-bottom:16px}
    ${isLive ? `.live-glow{position:absolute;top:-40px;right:-40px;width:200px;height:200px;background:radial-gradient(circle,${accentColor}15,transparent 70%);pointer-events:none}` : ""}
  </style>
</head>
<body>
  <div class="grid-bg"></div>
  <div class="card">
    ${isLive ? '<div class="live-glow"></div>' : ""}
    ${logoHtml}
    <div class="fw-tag">${fwEmoji} ${project.framework || "Node.js"}</div>
    <div class="badge">
      <span class="dot"></span>
      <span>${statusLabel}</span>
    </div>
    <h1>${project.name}</h1>
    <p class="desc">${project.description || "مشروع منشور عبر Qirox Cloud"}</p>
    <div class="meta">
      <div class="meta-item">
        <div class="meta-label">الفرع</div>
        <div class="meta-value">🌿 ${project.githubBranch || "main"}</div>
      </div>
      <div class="meta-item">
        <div class="meta-label">المستودع</div>
        <div class="meta-value" style="font-size:11px">📦 ${project.githubOwner}/${project.githubRepo}</div>
      </div>
      <div class="meta-item">
        <div class="meta-label">نوع الخدمة</div>
        <div class="meta-value">🔧 ${project.serviceType === "static" ? "موقع ثابت" : project.serviceType === "cron" ? "مهمة مجدولة" : project.serviceType === "worker" ? "خلفية" : "خدمة ويب"}</div>
      </div>
      <div class="meta-item">
        <div class="meta-label">آخر نشر</div>
        <div class="meta-value" style="font-size:11px">🕐 ${deployedAt || "—"}</div>
      </div>
    </div>
    <div class="actions">
      <a class="btn btn-primary" href="https://github.com/${project.githubOwner}/${project.githubRepo}" target="_blank" rel="noopener">
        <svg width="15" height="15" fill="currentColor" viewBox="0 0 24 24"><path d="M12 .5C5.37.5 0 5.87 0 12.5c0 5.3 3.44 9.8 8.2 11.4.6.1.83-.26.83-.58v-2.04c-3.34.72-4.04-1.61-4.04-1.61-.54-1.38-1.33-1.75-1.33-1.75-1.09-.74.08-.73.08-.73 1.2.09 1.84 1.24 1.84 1.24 1.07 1.83 2.8 1.3 3.49 1 .1-.78.42-1.3.76-1.6-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.12-.3-.54-1.52.12-3.18 0 0 1-.32 3.3 1.23a11.5 11.5 0 016 0C17 4.48 18 4.8 18 4.8c.66 1.66.24 2.88.12 3.18.77.84 1.24 1.91 1.24 3.22 0 4.61-2.8 5.63-5.48 5.92.43.37.81 1.1.81 2.22v3.3c0 .32.22.69.83.57C20.56 22.3 24 17.8 24 12.5 24 5.87 18.63.5 12 .5z"/></svg>
        عرض المستودع
      </a>
      <a class="btn btn-ghost" href="https://qiroxstudio.online" target="_blank">☁️ Qirox Cloud</a>
    </div>
    <div class="footer">
      <span>نُشر بواسطة</span>
      <a href="https://qiroxstudio.online" target="_blank">Qirox Cloud</a>
      <span>·</span>
      <span>${project.ownerName || "Qirox"}</span>
    </div>
  </div>
</body>
</html>`;
}

function saveDeployPage(slug: string, html: string): void {
  try {
    const dir = path.join(os.tmpdir(), "qirox-deployments", slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "index.html"), html, "utf-8");
  } catch (e) {
    console.error("[DeployCloud] Failed to save deploy page:", e);
  }
}

export function registerSubdomainMiddleware(app: Express): void {
  // BASE_DOMAIN e.g. "deployment.qiroxstudio.online"
  // We intercept requests like:  slug.deployment.qiroxstudio.online
  const deploymentDomain = BASE_DOMAIN; // e.g. deployment.qiroxstudio.online
  const mainDomain = deploymentDomain.split(".").slice(-2).join("."); // qiroxstudio.online

  app.use(async (req: Request, res: Response, next: NextFunction) => {
    const host = (req.headers.host || "").split(":")[0].toLowerCase();

    if (!host) return next();

    // Skip main domain and www
    if (host === mainDomain || host === `www.${mainDomain}`) return next();

    // Check if this is a subdomain of deploymentDomain: slug.deployment.qiroxstudio.online
    let slug: string | null = null;
    let hostProject: any = null;
    if (host.endsWith(`.${deploymentDomain}`)) {
      slug = host.slice(0, host.length - deploymentDomain.length - 1);
    } else if (host.endsWith(`.${mainDomain}`)) {
      // fallback: slug could be "slug.deployment" — skip non-cloud subdomains
      const prefix = host.slice(0, host.length - mainDomain.length - 1);
      if (!prefix.includes(".")) slug = prefix; // only bare subdomains
    }

    if (!slug) {
      hostProject = await DeploymentProjectModel.findOne({
        customDomain: host,
        status: { $nin: ["suspended", "failed"] },
      }).lean();
      if (hostProject) slug = String(hostProject.slug);
    }

    if (!slug || slug === "www" || slug === "api" || slug === "mail" || slug === "smtp") return next();

    try {
      const project = await DeploymentProjectModel.findOne({ slug }).lean() as any;
      if (!project) {
        return res.status(404).send(`
          <html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>غير موجود — Qirox Cloud</title>
          <style>*{margin:0;padding:0;box-sizing:border-box}body{background:#0a0a0f;color:#fff;font-family:system-ui;min-height:100vh;display:flex;align-items:center;justify-content:center;text-align:center}h1{font-size:48px;font-weight:900;margin-bottom:12px;opacity:.2}p{color:rgba(255,255,255,.4);margin-bottom:32px}a{color:#6366f1;text-decoration:none;font-weight:700}</style>
          </head><body><div><h1>404</h1><p>المشروع "${slug}" غير موجود على Qirox Cloud</p><a href="https://qiroxstudio.online">العودة للرئيسية</a></div></body></html>`);
      }
      if (!isRealDeployment(project)) return next();

      const deployDir = path.join(os.tmpdir(), "qirox-deployments", slug);
      const indexFile = path.join(deployDir, "index.html");
      if (existsSync(indexFile)) {
        return res.sendFile(indexFile);
      }

      const html = generateDeployPage(project);
      saveDeployPage(slug, html);
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.send(html);
    } catch (e) {
      next(e);
    }
  });
}
