import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  CheckCircle2, CircleDot, ExternalLink, Globe2, Loader2,
  Rocket, Server, ShieldCheck, Sparkles, TerminalSquare, Wifi,
  Image as ImageIcon,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useFeatureFlags } from "@/features/customer-journey/hooks/use-feature-flags";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface DeploymentPanelProps {
  projectId: string;
  onDownload: () => void;
}

interface SandboxProject {
  name?: string;
  githubRepo?: string;
  githubBranch?: string;
  buildCmd?: string;
  startCmd?: string;
  logoUrl?: string;
}

interface DeploymentProviderOption {
  id: string;
  label: string;
  configured: boolean;
  deployable: boolean;
  description?: string;
}

function parseRepo(value: string) {
  const match = value.match(/github\.com[/:]([^/]+)\/([^/#]+?)(?:\.git)?$/i);
  return match ? { owner: match[1], repo: match[2] } : null;
}

function statusLabel(status: string | undefined, ar: boolean) {
  const labels: Record<string, string> = {
    idle: ar ? "جاهز للنشر" : "Ready to deploy",
    building: ar ? "جارٍ البناء" : "Building",
    deploying: ar ? "جارٍ النشر" : "Deploying",
    live: ar ? "نشط" : "Live",
    failed: ar ? "فشل النشر" : "Failed",
    suspended: ar ? "متوقف" : "Suspended",
  };
  return labels[status || "idle"] || status || (ar ? "جاهز" : "Ready");
}

export function DeploymentPanel({ projectId, onDownload }: DeploymentPanelProps) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { flags: featureFlags } = useFeatureFlags();
  const buildLifecycleEnabled = featureFlags.FEATURE_QIROX_BUILD_V1 ?? true;
  const [customDomain, setCustomDomain] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [providerChoice, setProviderChoice] = useState("");
  const [preflightResult, setPreflightResult] = useState<{
    success: boolean;
    skipped?: boolean;
    command?: string;
    output?: string;
  } | null>(null);

  const { data: project } = useQuery<SandboxProject>({
    queryKey: ["/api/sandbox/projects", projectId],
  });
  const { data: sandboxEnvVars } = useQuery<{ key: string; value: string }[]>({
    queryKey: ["/api/sandbox/projects", projectId, "env"],
  });
  const { data: config } = useQuery<any>({
    queryKey: ["/api/deploy/config"],
  });
  const providers: DeploymentProviderOption[] = Array.isArray(config?.providers) ? config.providers : [];
  const selectedProvider = providerChoice || String(config?.mode || "simulation");
  const selectedProviderInfo = providers.find((item) => item.id === selectedProvider);
  const simulationSelected = selectedProvider === "simulation";
  const { data: deploymentProjects, isLoading: projectsLoading } = useQuery<any[]>({
    queryKey: ["/api/deploy/projects"],
    retry: false,
  });

  const repo = useMemo(() => parseRepo(String(project?.githubRepo || "")), [project?.githubRepo]);
  const deployment = useMemo(() => {
    if (!repo || !Array.isArray(deploymentProjects)) return null;
    return deploymentProjects.find(
      (item) => String(item.githubOwner).toLowerCase() === repo.owner.toLowerCase()
        && String(item.githubRepo).toLowerCase() === repo.repo.toLowerCase(),
    ) || null;
  }, [deploymentProjects, repo]);

  const { data: deploymentDetails } = useQuery<any>({
    queryKey: ["/api/deploy/projects", deployment?.id],
    enabled: Boolean(deployment?.id),
  });
  const activeDeployment = deploymentDetails || deployment;
  const { data: runs } = useQuery<any[]>({
    queryKey: ["/api/deploy/projects", activeDeployment?.id, "runs"],
    enabled: Boolean(activeDeployment?.id),
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      if (!repo) throw new Error(ar ? "اربط مستودع GitHub أولاً" : "Connect a GitHub repository first");
      const res = await apiRequest("POST", "/api/deploy/projects", {
        name: project?.name || repo.repo,
        description: ar ? "نشر مشروع من بيئة QIROX" : "Deployment from QIROX Workspace",
        githubOwner: repo.owner,
        githubRepo: repo.repo,
        githubBranch: project?.githubBranch || "main",
        buildCommand: project?.buildCmd || "npm run build",
        startCommand: project?.startCmd || "npm start",
        outputDir: "dist",
        provider: buildLifecycleEnabled
          ? selectedProvider
          : (config?.mode === "vercel" ? "vercel" : "simulation"),
        logoUrl: logoUrl.trim(),
        envVars: (sandboxEnvVars || [])
          .filter((item) => item.key && item.value)
          .map((item) => ({ key: item.key, value: item.value, isSecret: true })),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || body.error || "Deployment project could not be created");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/deploy/projects"] });
      toast({
        title: ar ? "تم تجهيز مشروع النشر" : "Deployment project is ready",
        description: simulationSelected
          ? (ar ? "محاكاة فقط — لم يتم إنشاء خدمة عامة." : "Simulation only — no public service was created.")
          : undefined,
      });
    },
    onError: (error: Error) => toast({ title: ar ? "تعذر تجهيز النشر" : "Deployment setup failed", description: error.message, variant: "destructive" }),
  });

  const logoMutation = useMutation({
    mutationFn: async () => {
      const nextLogo = logoUrl.trim();
      await apiRequest("PATCH", `/api/sandbox/projects/${projectId}`, { logoUrl: nextLogo });
      if (activeDeployment?.id) {
        await apiRequest("PATCH", `/api/deploy/projects/${activeDeployment.id}/logo`, { logoUrl: nextLogo });
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/sandbox/projects", projectId] });
      queryClient.invalidateQueries({ queryKey: ["/api/deploy/projects"] });
      queryClient.invalidateQueries({ queryKey: ["/api/deploy/projects", activeDeployment?.id] });
      toast({ title: ar ? "تم تحديث هوية المشروع" : "Project identity updated" });
    },
    onError: (error: Error) => toast({ title: ar ? "تعذر تحديث الشعار" : "Could not update logo", description: error.message, variant: "destructive" }),
  });

  const preflightMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/sandbox/projects/${projectId}/preflight`, {});
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.message || body.error || body.output || (ar ? "فشل فحص البناء" : "Build preflight failed"));
      }
      return body;
    },
    onSuccess: (body) => {
      setPreflightResult(body);
      toast({
        title: body.skipped
          ? (ar ? "لا يوجد بناء مطلوب" : "No build step required")
          : (ar ? "فحص البناء ناجح" : "Build preflight passed"),
      });
    },
    onError: (error: Error) => {
      setPreflightResult({ success: false, output: error.message });
      toast({ title: ar ? "فشل فحص البناء" : "Build preflight failed", description: error.message, variant: "destructive" });
    },
  });

  const deployMutation = useMutation({
    mutationFn: async () => {
      const preflightRes = await apiRequest("POST", `/api/sandbox/projects/${projectId}/preflight`, {});
      const preflightBody = await preflightRes.json().catch(() => ({}));
      setPreflightResult(preflightBody);
      if (!preflightRes.ok || preflightBody.success !== true) {
        throw new Error(preflightBody.message || preflightBody.error || preflightBody.output || (ar ? "فشل فحص البناء" : "Build preflight failed"));
      }
      const res = await apiRequest("POST", `/api/deploy/projects/${activeDeployment?.id}/deploy`, {});
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || body.error || "Deployment failed");
      }
      return res.json();
    },
    onSuccess: (result: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/deploy/projects", activeDeployment?.id] });
      queryClient.invalidateQueries({ queryKey: ["/api/deploy/projects", activeDeployment?.id, "runs"] });
      toast({
        title: result?.isSimulated
          ? (ar ? "اكتملت المحاكاة فقط" : "Simulation completed only")
          : (ar ? "بدأ النشر" : "Deployment started"),
        description: result?.isSimulated
          ? (ar ? "لم تُرفع الملفات ولم يُنشأ رابط عام." : "No files were uploaded and no public URL was created.")
          : undefined,
      });
    },
    onError: (error: Error) => toast({ title: ar ? "لم يبدأ النشر" : "Deployment was not started", description: error.message, variant: "destructive" }),
  });

  const domainMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PUT", `/api/deploy/projects/${activeDeployment?.id}`, {
        customDomain: customDomain.trim().toLowerCase(),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || body.error || "Domain could not be saved");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/deploy/projects", activeDeployment?.id] });
      toast({ title: ar ? "تم حفظ النطاق" : "Domain saved" });
    },
    onError: (error: Error) => toast({ title: ar ? "تعذر حفظ النطاق" : "Could not save domain", description: error.message, variant: "destructive" }),
  });

  const status = activeDeployment?.status || "idle";
  const simulatedDeployment = activeDeployment?.isSimulated === true || activeDeployment?.provider === "simulation";
  const liveUrl = simulatedDeployment
    ? ""
    : activeDeployment?.customDomain
    ? `https://${activeDeployment.customDomain}`
    : activeDeployment?.domain
      ? `https://${activeDeployment.domain}`
      : "";
  const latestRun = runs?.[0];

  useEffect(() => {
    if (project?.logoUrl && !logoUrl) setLogoUrl(project.logoUrl);
  }, [project?.logoUrl, logoUrl]);

  useEffect(() => {
    setProviderChoice("");
  }, [projectId]);

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-background text-foreground">
      <div className="border-b border-border px-4 py-4">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted text-foreground">
            <Rocket className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold">{ar ? "النشر" : "Deploy"}</div>
            <div className="truncate text-[11px] text-muted-foreground">
              {ar ? "انقل مشروعك إلى رابط حي" : "Ship your project to a live URL"}
            </div>
          </div>
          <span className="ms-auto rounded-full border border-border px-2 py-1 text-[10px] text-muted-foreground">
            {config?.mode === "vercel" ? "Vercel" : "QIROX Cloud"}
          </span>
        </div>
      </div>

      <div className="space-y-4 p-4">
        <div className="rounded-xl border border-border bg-card p-3">
          <div className="mb-3 flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-muted text-foreground">
              <ImageIcon className="h-3.5 w-3.5" />
            </div>
            <div>
              <div className="text-xs font-semibold">{ar ? "هوية المشروع" : "Project identity"}</div>
              <div className="text-[10px] text-muted-foreground">{ar ? "يظهر خارجياً وفي صفحة المشروع المنشورة" : "Shown on external cards and the published project page"}</div>
            </div>
          </div>
          <div className="flex gap-2">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-background">
              {logoUrl ? <img src={logoUrl} alt="" className="h-full w-full object-contain" /> : <span className="text-sm font-bold text-foreground">{(project?.name || "Q").charAt(0).toUpperCase()}</span>}
            </div>
            <Input
              value={logoUrl}
              onChange={(event) => setLogoUrl(event.target.value)}
              placeholder="https://example.com/logo.png"
              className="h-9 border-border bg-background text-xs text-foreground placeholder:text-muted-foreground"
              dir="ltr"
              data-testid="input-project-logo-url"
            />
            <Button
              className="h-9 shrink-0 bg-foreground px-3 text-xs text-background hover:bg-foreground/80"
              onClick={() => logoMutation.mutate()}
              disabled={logoMutation.isPending || !logoUrl.trim()}
              data-testid="button-save-project-logo"
            >
              {logoMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : (ar ? "حفظ" : "Save")}
            </Button>
          </div>
          <p className="mt-2 text-[10px] leading-4 text-muted-foreground">
            {ar ? "استخدم رابط صورة HTTPS. لن يتم تغيير شعار QIROX العام، هذا الشعار خاص بهذا المشروع فقط." : "Use an HTTPS image URL. This changes only this project identity, not the global QIROX logo."}
          </p>
        </div>

        {!repo ? (
          <div className="rounded-xl border border-border bg-muted p-4 text-xs leading-5 text-foreground">
            {ar ? "لا يوجد مستودع GitHub مرتبط بهذا الـWorkspace. اربط المستودع أولاً من تبويب Git." : "This workspace has no linked GitHub repository. Connect one from Git first."}
          </div>
        ) : (
          <>
            <div className="rounded-xl border border-border bg-card p-3">
              <div className="mb-2 flex items-center gap-2 text-[11px] text-muted-foreground">
                <Server className="h-3.5 w-3.5" />
                {ar ? "مصدر النشر" : "Deployment source"}
              </div>
              <div className="truncate font-mono text-xs text-foreground" dir="ltr">
                {repo.owner}/{repo.repo}
              </div>
              <div className="mt-1 text-[10px] text-muted-foreground" dir="ltr">
                {project?.githubBranch || "main"}
              </div>
            </div>

            {!activeDeployment ? (
              <div className="rounded-xl border border-dashed border-border bg-card p-4">
                <div className="mb-3 flex items-start gap-3">
                  <Sparkles className="mt-0.5 h-4 w-4 text-foreground" />
                  <div>
                    <div className="text-xs font-semibold">{ar ? "جهّز أول نشر" : "Prepare your first deployment"}</div>
                    <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                      {ar ? "اختر مزوداً متصلاً. وضع المحاكاة لا ينشئ خدمة عامة أو رابطاً حياً." : "Choose a connected provider. Simulation does not create a public service or live URL."}
                    </p>
                  </div>
                </div>
                {buildLifecycleEnabled && (
                  <div className="mb-3 space-y-2">
                    <Select value={selectedProvider} onValueChange={setProviderChoice}>
                      <SelectTrigger className="h-9 text-xs" data-testid="select-deployment-provider">
                        <SelectValue placeholder={ar ? "اختر مزود النشر" : "Choose a provider"} />
                      </SelectTrigger>
                      <SelectContent>
                        {providers.map((provider) => (
                          <SelectItem key={provider.id} value={provider.id} disabled={!provider.deployable}>
                            {provider.id === "simulation"
                              ? (ar ? "محاكاة فقط (بدون نشر عام)" : "Simulation only (no public deploy)")
                              : provider.label}
                            {!provider.deployable ? (ar ? " — غير متصل" : " — not connected") : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {selectedProviderInfo?.description && (
                      <p className="text-[10px] leading-4 text-muted-foreground">{selectedProviderInfo.description}</p>
                    )}
                    {simulationSelected && (
                      <p className="rounded-md border border-amber-500/30 bg-amber-500/5 p-2 text-[10px] leading-4 text-amber-800 dark:text-amber-200" role="status">
                        {ar
                          ? "المحاكاة لا ترفع الكود ولا تنشئ رابطاً عاماً. اختر Vercel أو Render أو Railway بعد ربطه للنشر الفعلي."
                          : "Simulation does not upload code or create a public URL. Connect Vercel, Render, or Railway for a real deployment."}
                      </p>
                    )}
                  </div>
                )}
                <Button
                  className="h-9 w-full bg-foreground text-xs font-semibold text-background hover:bg-foreground/80"
                  onClick={() => createMutation.mutate()}
                  disabled={createMutation.isPending || projectsLoading || (buildLifecycleEnabled && (!config || !selectedProviderInfo?.deployable))}
                  data-testid="button-create-deployment"
                >
                  {createMutation.isPending ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Rocket className="me-2 h-4 w-4" />}
                  {ar ? "تجهيز النشر" : "Prepare deployment"}
                </Button>
              </div>
            ) : (
              <>
                <div className="rounded-xl border border-border bg-card p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {status === "live" && !simulatedDeployment ? <CheckCircle2 className="h-4 w-4 text-foreground" /> : <CircleDot className="h-4 w-4 text-muted-foreground" />}
                      <span className="text-xs font-semibold">
                        {simulatedDeployment
                          ? (ar ? "محاكاة فقط — غير منشور" : "Simulation only — not published")
                          : statusLabel(status, ar)}
                      </span>
                    </div>
                    <span className="text-[10px] text-muted-foreground" dir="ltr">{simulatedDeployment ? "simulation" : activeDeployment.provider}</span>
                  </div>
                  {simulatedDeployment && (
                    <p className="mt-2 text-[10px] leading-4 text-amber-800 dark:text-amber-200">
                      {ar ? "لم يتم رفع الملفات إلى مزود ولم يُنشأ رابط عام." : "No provider received the files and no public URL was created."}
                    </p>
                  )}
                  {liveUrl && (
                    <a href={liveUrl} target="_blank" rel="noreferrer" className="mt-3 flex items-center gap-2 rounded-lg bg-muted px-2.5 py-2 text-[11px] text-foreground hover:bg-accent" dir="ltr">
                      <Globe2 className="h-3.5 w-3.5" />
                      <span className="truncate">{liveUrl.replace(/^https?:\/\//, "")}</span>
                      <ExternalLink className="ms-auto h-3 w-3 shrink-0" />
                    </a>
                  )}
                </div>

                <Button
                  className="h-10 w-full bg-foreground text-xs font-semibold text-background hover:bg-foreground/80"
                  onClick={() => deployMutation.mutate()}
                   disabled={deployMutation.isPending || preflightMutation.isPending || ["building", "deploying"].includes(status)}
                  data-testid="button-deploy-project"
                >
                  {deployMutation.isPending ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Rocket className="me-2 h-4 w-4" />}
                   {simulatedDeployment
                     ? (ar ? "تشغيل محاكاة فقط" : "Run simulation only")
                     : status === "live"
                       ? (ar ? "فحص ثم نشر نسخة جديدة" : "Check & deploy new version")
                       : (ar ? "فحص ثم نشر الآن" : "Check & deploy now")}
                </Button>

                 <div className="rounded-xl border border-border bg-card p-3">
                   <div className="flex items-center justify-between gap-2">
                     <div className="flex items-center gap-2 text-xs font-semibold">
                       <ShieldCheck className="h-4 w-4 text-foreground" />
                       {ar ? "فحص ما قبل النشر" : "Pre-deployment check"}
                     </div>
                     <Button
                       variant="outline"
                       className="h-7 px-2 text-[10px]"
                       onClick={() => preflightMutation.mutate()}
                       disabled={preflightMutation.isPending || deployMutation.isPending}
                       data-testid="button-run-deployment-preflight"
                     >
                       {preflightMutation.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : (ar ? "فحص الآن" : "Run check")}
                     </Button>
                   </div>
                   <p className="mt-2 text-[10px] leading-4 text-muted-foreground">
                     {ar ? "لن يبدأ النشر إذا فشل بناء النسخة الحالية. سيتم إعادة الفحص تلقائياً عند الضغط على النشر." : "Deployment will not start if the current source fails to build. The check also runs automatically when deploying."}
                   </p>
                   {preflightResult && (
                     <div className={`mt-2 rounded-lg border p-2 text-[10px] ${preflightResult.success ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300" : "border-red-500/30 bg-red-500/5 text-red-600 dark:text-red-300"}`}>
                       <div className="font-semibold">
                         {preflightResult.success
                           ? (preflightResult.skipped ? (ar ? "تم تجاوز البناء" : "Build skipped") : (ar ? "البناء ناجح" : "Build passed"))
                           : (ar ? "البناء فشل" : "Build failed")}
                       </div>
                       {preflightResult.command && <div className="mt-1 font-mono" dir="ltr">{preflightResult.command}</div>}
                       {preflightResult.output && <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap font-mono leading-4" dir="ltr">{preflightResult.output.slice(-3000)}</pre>}
                     </div>
                   )}
                 </div>

                {!simulatedDeployment && <div className="rounded-xl border border-border bg-card p-3">
                  <div className="mb-2 flex items-center gap-2 text-xs font-semibold">
                    <Globe2 className="h-4 w-4 text-foreground" />
                    {ar ? "النطاق الخاص" : "Custom domain"}
                  </div>
                  <div className="flex gap-2">
                    <Input
                      value={customDomain || activeDeployment.customDomain || ""}
                      onChange={(event) => setCustomDomain(event.target.value)}
                      placeholder="app.example.com"
                      className="h-8 border-border bg-background text-xs text-foreground placeholder:text-muted-foreground"
                      dir="ltr"
                      data-testid="input-custom-domain"
                    />
                    <Button
                      className="h-8 shrink-0 bg-foreground px-3 text-xs text-background hover:bg-foreground/80"
                      onClick={() => domainMutation.mutate()}
                      disabled={!customDomain.trim() || domainMutation.isPending}
                      data-testid="button-save-custom-domain"
                    >
                      {domainMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : (ar ? "ربط" : "Connect")}
                    </Button>
                  </div>
                  <div className="mt-2 flex items-start gap-2 text-[10px] leading-4 text-muted-foreground">
                    <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-foreground" />
                    <span>{ar ? `أضف CNAME إلى ${activeDeployment.domain || "رابط QIROX Cloud"} ثم انتظر التحقق.` : `Add a CNAME pointing to ${activeDeployment.domain || "your QIROX Cloud URL"} and wait for verification.`}</span>
                  </div>
                </div>}

                <div className="rounded-xl border border-border bg-card p-3">
                  <div className="mb-2 flex items-center gap-2 text-xs font-semibold">
                    <TerminalSquare className="h-4 w-4 text-muted-foreground" />
                    {ar ? "آخر عملية نشر" : "Latest deployment"}
                  </div>
                  {latestRun ? (
                    <div className="space-y-1 text-[10px] text-muted-foreground">
                      <div className="flex justify-between gap-3"><span>{latestRun.commitMsg || "Manual deployment"}</span><span dir="ltr">{latestRun.status}</span></div>
                      <div dir="ltr">{latestRun.commitSha?.slice(0, 10) || "—"}</div>
                    </div>
                  ) : (
                    <div className="text-[10px] text-muted-foreground">{ar ? "لا توجد عمليات نشر بعد." : "No deployments yet."}</div>
                  )}
                </div>
              </>
            )}
          </>
        )}

        <div className="flex items-center justify-between border-t border-border pt-3">
          <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
            <Wifi className="h-3.5 w-3.5 text-foreground" />
            {ar ? "بيئة النشر متاحة" : "Deployment environment available"}
          </div>
          <Button variant="ghost" className="h-7 px-2 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground" onClick={onDownload} data-testid="button-download-deployment-zip">
            {ar ? "تنزيل ZIP" : "Download ZIP"}
          </Button>
        </div>
      </div>
    </div>
  );
}