import type { Express, Request, Response } from "express";
import mongoose from "mongoose";
import { SandboxAgentChangeSetModel, SandboxFileModel, SandboxProjectModel } from "./models/sandbox";
import { proposeSandboxAgentChanges } from "./sandbox-agent";
import {
  SandboxChangeError, assertChangeFilesMatch, contentHash, prepareChangeFiles,
  validateChangeCommands, validateChangeConfig, withSandboxChangeLock, writeChangeFiles,
  type ChangeFile,
} from "./sandbox-changes";
import { getFlags, FeatureFlag } from "./infrastructure";
import { isRunning } from "./sandbox-runner";

type Access = (req: Request, res: Response) => Promise<{ user: any; project: any } | null>;
const CONFIG_KEYS = ["entryFile", "startCmd", "installCmd", "buildCmd"] as const;
function projectConfig(project: any) {
  return Object.fromEntries(CONFIG_KEYS.map((key) => [key, String(project[key] || "")]));
}
function publicChange(change: any) {
  const object = change.toObject ? change.toObject() : change;
  return {
    id: String(object._id), summary: object.summary, status: object.status,
    files: (object.files || []).map((file: ChangeFile) => ({
      path: file.path, beforeExists: file.beforeExists,
      beforeContent: file.beforeContent, proposedContent: file.proposedContent,
    })),
    commands: object.commands || [], config: object.config || {},
    createdAt: object.createdAt, appliedAt: object.appliedAt,
    rolledBackAt: object.rolledBackAt, applyError: object.applyError,
  };
}

async function syncFiles(projectId: any, files: ChangeFile[], rollback: boolean) {
  for (const file of files) {
    if (rollback && !file.beforeExists) await SandboxFileModel.deleteOne({ projectId, path: file.path });
    else {
      const content = rollback ? file.beforeContent : file.proposedContent;
      await SandboxFileModel.updateOne({ projectId, path: file.path }, { $set: {
        type: "file", content, size: Buffer.byteLength(content),
        hash: contentHash(content), syncedAt: new Date(),
      } }, { upsert: true });
    }
  }
}

// Injectable proposal generator keeps HTTP regression tests independent of an
// external AI account. Production uses the real shared QIROX AI client.
export function registerSandboxReviewRoutes(
  app: Express, requireProjectAccess: Access,
  propose = proposeSandboxAgentChanges,
) {
  const base = "/api/sandbox/projects/:id/ai/v2";
  const wrap = (handler: (req: Request, res: Response, ctx: { user: any; project: any }) => Promise<any>) =>
    async (req: Request, res: Response) => {
      if (!getFlags().isEnabled(FeatureFlag.QIROX_BUILD_REVIEW_V2)) {
        return res.status(404).json({ error: "الميزة غير مفعلة." });
      }
      try {
        const ctx = await requireProjectAccess(req, res);
        if (!ctx) return;
        await handler(req, res, ctx);
      } catch (error: any) {
        res.status(error instanceof SandboxChangeError ? error.status : 500)
          .json({ error: error.message || "تعذر إكمال مراجعة التغييرات." });
      }
    };

  app.get(`${base}/changes`, wrap(async (_req, res, ctx) => {
    const changes = await SandboxAgentChangeSetModel.find({ projectId: ctx.project._id })
      .sort({ createdAt: -1 }).limit(20).lean();
    res.json({ changes: changes.map(publicChange) });
  }));

  app.post(`${base}/propose`, wrap(async (req, res, ctx) => {
    const prompt = String(req.body?.prompt || "").trim();
    if (!prompt || prompt.length > 8_000) throw new SandboxChangeError("اكتب طلباً بين حرف واحد و8000 حرف.", 400);
    const mode = req.body?.mode === "plan" ? "plan" : "edit";
    const pid = String(ctx.project._id);
    await withSandboxChangeLock(pid, async () => {
      if (isRunning(pid)) throw new SandboxChangeError("أوقف المشروع قبل إعداد التغييرات لحماية ملفاتك.");
      const pending = await SandboxAgentChangeSetModel.countDocuments({ projectId: ctx.project._id, status: "pending" });
      if (pending >= 10) throw new SandboxChangeError("راجع أو ارفض الاقتراحات السابقة قبل إنشاء اقتراح جديد.", 429);
      const proposal = await propose({
        projectId: pid,
        prompt: mode === "plan"
          ? `المطلوب خطة فقط دون أي تعديلات؛ أعد patches فارغة وconfig فارغة وcommands فارغة. اكتب خطوات التنفيذ في summary.\n${prompt}`
          : prompt,
      });
      const files = mode === "plan" ? [] : prepareChangeFiles(pid, proposal);
      const config = mode === "plan" ? {} : validateChangeConfig(proposal.config);
      const commands = mode === "plan" ? [] : validateChangeCommands(proposal.commands);
      const change = await SandboxAgentChangeSetModel.create({
        projectId: ctx.project._id, ownerId: ctx.user._id || ctx.user.id,
        summary: proposal.summary, files, commands, config,
        originalConfig: projectConfig(ctx.project), status: "pending",
      });
      res.status(201).json({ change: publicChange(change) });
    });
  }));

  for (const action of ["apply", "rollback", "discard"] as const) {
    app.post(`${base}/changes/:changeId/${action}`, wrap(async (req, res, ctx) => {
      if (!mongoose.isValidObjectId(req.params.changeId)) throw new SandboxChangeError("معرّف الاقتراح غير صالح.", 400);
      const pid = String(ctx.project._id);
      await withSandboxChangeLock(pid, async () => {
        const change = await SandboxAgentChangeSetModel.findOne({
          _id: req.params.changeId, projectId: ctx.project._id,
        });
        if (!change) throw new SandboxChangeError("الاقتراح غير موجود في هذا المشروع.", 404);
        const required = action === "rollback" ? "applied" : "pending";
        if (change.status !== required) throw new SandboxChangeError("تغيرت حالة الاقتراح؛ حدّث قائمة التغييرات.");
        if (action === "discard") {
          await SandboxAgentChangeSetModel.updateOne({ _id: change._id, status: "pending" }, { $set: { status: "discarded" } });
          change.status = "discarded";
          return res.json({ change: publicChange(change) });
        }
        const { getE2BAvailability, hasRemoteRuntimeLease } = await import("./sandbox-e2b");
        if (isRunning(pid) || (getE2BAvailability().available && await hasRemoteRuntimeLease(pid))) {
          throw new SandboxChangeError("أوقف تشغيل المشروع قبل اعتماد التغييرات أو استعادتها.");
        }
        const rollback = action === "rollback";
        const files = change.files.map((file: any) => file.toObject ? file.toObject() : file) as ChangeFile[];
        assertChangeFilesMatch(pid, files, rollback);
        const config = validateChangeConfig(change.config);
        const original = change.originalConfig || {};
        const latest = await SandboxProjectModel.findById(ctx.project._id).lean();
        if (!latest) throw new SandboxChangeError("المشروع غير موجود.", 404);
        for (const key of Object.keys(config)) {
          const expected = rollback ? config[key as keyof typeof config] : original[key];
          if (String((latest as any)[key] || "") !== String(expected || "")) {
            throw new SandboxChangeError("تغيرت إعدادات المشروع بعد إعداد الاقتراح؛ لم تُستبدل إعداداتك.");
          }
        }
        // CAS makes a second server fail closed rather than applying the same
        // change twice. An interrupted apply stays 'applying' for investigation.
        const claimed = await SandboxAgentChangeSetModel.updateOne(
          { _id: change._id, status: required }, { $set: { status: "applying" } },
        );
        if (claimed.modifiedCount !== 1) throw new SandboxChangeError("بدأ اعتماد الاقتراح من جلسة أخرى.");
        let wrote = false;
        try {
          writeChangeFiles(pid, files, rollback);
          wrote = true;
          await syncFiles(ctx.project._id, files, rollback);
          const nextConfig = rollback
            ? Object.fromEntries(Object.keys(config).map((key) => [key, original[key] || ""]))
            : config;
          if (Object.keys(nextConfig).length) {
            await SandboxProjectModel.updateOne({ _id: ctx.project._id }, { $set: nextConfig });
          }
          const status = rollback ? "rolled_back" : "applied";
          const dates = rollback ? { rolledBackAt: new Date() } : { appliedAt: new Date() };
          await SandboxAgentChangeSetModel.updateOne({ _id: change._id }, { $set: { status, ...dates } });
          change.status = status;
          Object.assign(change, dates);
          res.json({ change: publicChange(change) });
        } catch (error: any) {
          if (wrote) {
            try {
              writeChangeFiles(pid, files, !rollback);
              await syncFiles(ctx.project._id, files, !rollback);
              const previous = rollback ? config : Object.fromEntries(Object.keys(config).map((key) => [key, original[key] || ""]));
              if (Object.keys(previous).length) await SandboxProjectModel.updateOne({ _id: ctx.project._id }, { $set: previous });
            } catch {
              // Never report success after a failed compensation. Saved before
              // images stay available to an operator for recovery.
            }
          }
          await SandboxAgentChangeSetModel.updateOne({ _id: change._id }, {
            $set: { status: "apply_failed", applyError: "تعذر حفظ التغييرات بالكامل؛ احتُفظ بنسخة المراجعة للاستعادة." },
          });
          throw error;
        }
      });
    }));
  }
}
