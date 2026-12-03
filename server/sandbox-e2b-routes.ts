import type { Express, Request, Response, NextFunction } from "express";
import { SandboxProjectModel } from "./models/sandbox";
import { e2bRuntime, getE2BAvailability, hasRemoteRuntimeLease } from "./sandbox-e2b";
import { RemoteExecutionError } from "./sandbox-e2b-policy";

type Context = { user: any; project: any };
export function registerE2BRuntimeRoutes(
  app: Express,
  access: (req: Request, res: Response) => Promise<Context | null>,
  readEnvironment: (projectId: any) => Promise<Record<string, string>>,
) {
  for (const action of ["start", "restart", "stop", "command", "build", "preflight", "status"]) {
    const handler = async (req: Request, res: Response, next: NextFunction) => {
      const enabled = getE2BAvailability().available;
      const v2 = req.path.includes("/runtime/v2/");
      if (!enabled && action !== "stop") {
        if (v2) return res.status(404).json({ error: "التشغيل التجريبي غير مفعل." });
        return next();
      }
      const ctx = await access(req, res);
      if (!ctx) return;
      const id = String(ctx.project._id);
      const owner = String(ctx.user._id || ctx.user.id);
      try {
        if (action === "status") return res.json({ projectId: id, ...await e2bRuntime.status(id) });
        if (action === "stop") {
          // A stop never creates or resumes resources, and works after a kill
          // switch is flipped. Leave the legacy stop route for non-remote runs.
          if (!await hasRemoteRuntimeLease(id)) {
            if (v2) return res.json({ success: true });
            return next();
          }
          await e2bRuntime.stop(id);
          await (SandboxProjectModel as any).findByIdAndUpdate(id, { status: "stopped", port: null, lastStoppedAt: new Date() });
          return res.json({ success: true });
        }
        const env = await readEnvironment(ctx.project._id);
        if (action === "start" || action === "restart") {
          const { synchronizeSaasWorkspace } = await import("./domains/saas-builder/workspace");
          await synchronizeSaasWorkspace(ctx.project);
          if (action === "restart") await e2bRuntime.stop(id);
          const result = await e2bRuntime.start(id, owner, {
            startCmd: /^(?:npx\s+)?vite\b/.test(String(ctx.project.startCmd || ""))
              ? `${ctx.project.startCmd} --base /sandbox/${id}/preview/`
              : ctx.project.startCmd,
            installCmd: req.body?.install !== false ? ctx.project.installCmd : undefined,
            env,
          });
          try {
            await (SandboxProjectModel as any).findByIdAndUpdate(id, { status: "running", port: result.port, lastStartedAt: new Date() });
          } catch (error) {
            await e2bRuntime.stop(id);
            throw error;
          }
          return res.json({ success: true, ...result });
        }
        let command = action === "command" ? String(req.body?.command || "") : String(ctx.project.buildCmd || "");
        if (!command && action === "preflight") {
          const { readFile } = await import("./sandbox-fs");
          try {
            if (JSON.parse(readFile(id, "package.json"))?.scripts?.build) command = "npm run build";
          } catch { /* a static/runtime-only project can have no build step */ }
          if (!command) return res.json({ success: true, skipped: true, command: "", output: "لا توجد خطوة بناء لهذا المشروع." });
        }
        if (!command.trim()) throw new RemoteExecutionError("حدد أمرًا في إعدادات المشروع أولاً.", 400);
        const result = await e2bRuntime.command(id, owner, command, env);
        return res.status(result.ok ? 200 : 422).json({
          success: result.ok, command, output: result.output, skipped: false,
          ...(result.ok ? {} : { error: "لم ينجح الأمر؛ راجع سجل التشغيل." }),
        });
      } catch (error) {
        const expected = error instanceof RemoteExecutionError;
        res.status(expected ? error.status : 502).json({
          error: expected ? error.message : "تعذر التواصل مع خدمة التشغيل. لم يُنفذ كود المشروع محليًا.",
        });
      }
    };
    const method = action === "status" ? "get" : "post";
    app[method](`/api/sandbox/projects/:id/runtime/v2/${action}`, handler);
    app[method](`/api/sandbox/projects/:id/${action}`, handler);
  }
}
