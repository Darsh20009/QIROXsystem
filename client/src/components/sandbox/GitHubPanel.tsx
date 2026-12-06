import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useFeatureFlags } from "@/features/customer-journey/hooks/use-feature-flags";
import {
  Loader2, Download, Upload, GitBranch, GitCommit,
  FileWarning, CheckCircle, AlertCircle, ExternalLink, ShieldCheck, RefreshCw
} from "lucide-react";
import { SiGithub } from "react-icons/si";
import { Badge } from "@/components/ui/badge";

interface GitHubPanelProps {
  projectId: string;
  adminOrderId?: string;
  beforePush?: () => Promise<void>;
}

interface GitReview {
  branch: string;
  baseBranch: string;
  workingBranch: string;
  isClean: boolean;
  files: Array<{ path: string; from?: string; status: string }>;
  diff: string;
  reviewHash: string;
  canPush: boolean;
  blocked: Array<{ path: string; reason: string }>;
}

export function GitHubPanel({ projectId, adminOrderId, beforePush }: GitHubPanelProps) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { flags: featureFlags, isLoading: featureFlagsLoading, isError: featureFlagsError } = useFeatureFlags();
  const safeGitHubEnabled = featureFlags.FEATURE_QIROX_BUILD_GITHUB_V2 ?? false;
  const [importUrl, setImportUrl] = useState("");
  const [importPat, setImportPat] = useState("");
  const [importBranch, setImportBranch] = useState("main");
  const [pushPat, setPushPat] = useState("");
  const [pushRepo, setPushRepo] = useState("");
  const [pushBranch, setPushBranch] = useState("main");
  const [commitMsg, setCommitMsg] = useState("");

  const { data: adminCode } = useQuery<any>({
    queryKey: ["/api/admin/orders", adminOrderId, "github", "code"],
    enabled: !!adminOrderId,
    retry: false,
  });
  const { data: workspaceProject } = useQuery<any>({
    queryKey: ["/api/sandbox/projects", projectId],
    enabled: !adminOrderId,
  });
  const { data: githubOAuthAvailable } = useQuery<{ available: boolean }>({
    queryKey: ["/api/deploy/github/oauth/available"],
    enabled: safeGitHubEnabled,
    retry: false,
  });
  const {
    data: githubConnection,
    refetch: refetchGitHubConnection,
  } = useQuery<{ connected: boolean; login?: string; name?: string }>({
    queryKey: ["/api/deploy/github/oauth/status"],
    enabled: safeGitHubEnabled,
    retry: false,
  });

  const adminSyncMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/admin/orders/${adminOrderId}/github/code/workspace/sync`, {});
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/orders", adminOrderId, "github", "code"] });
      toast({ title: ar ? "تمت مزامنة مساحة العمل" : "Workspace synced from GitHub" });
    },
    onError: (err: Error) => toast({ title: ar ? "فشل التزامن" : "Sync failed", description: err.message, variant: "destructive" }),
  });

  const adminPushMutation = useMutation({
    mutationFn: async () => {
      await beforePush?.();
      const res = await apiRequest("POST", `/api/admin/orders/${adminOrderId}/github/code/workspace/push`, {
        commitMessage: commitMsg || (ar ? "تحديث من بيئة تطوير QIROX" : "Update from QIROX Code Workspace"),
      });
      return res.json();
    },
    onSuccess: (data) => {
      setCommitMsg("");
      queryClient.invalidateQueries({ queryKey: ["/api/admin/orders", adminOrderId, "github", "code"] });
      toast({
        title: ar ? "تم رفع التعديلات إلى GitHub" : "Changes pushed to GitHub",
        description: data?.backupBranch ? `${ar ? "نسخة حماية: " : "Safety backup: "}${data.backupBranch}` : undefined,
      });
    },
    onError: (err: Error) => toast({ title: ar ? "فشل رفع التعديلات" : "Push failed", description: err.message, variant: "destructive" }),
  });

  interface GitCommitInfo {
    hash: string;
    message: string;
    date?: string;
  }

  interface GitStatusResult {
    branch: string;
    isClean: boolean;
    modified?: string[];
    created?: string[];
    deleted?: string[];
    lastCommits?: GitCommitInfo[];
  }

  const { data: gitStatus, isLoading: statusLoading } = useQuery<GitStatusResult>({
    queryKey: ["/api/sandbox/projects", projectId, "github", "status"],
    retry: false,
  });
  const gitReviewQueryKey = ["/api/sandbox/projects", projectId, "github", "v2", "diff"];
  const {
    data: gitReview,
    isFetching: reviewLoading,
    refetch: refreshGitReview,
  } = useQuery<GitReview>({
    queryKey: gitReviewQueryKey,
    enabled: safeGitHubEnabled && !adminOrderId,
    retry: false,
  });

  const importMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", `/api/sandbox/projects/${projectId}/github/import`, {
        repoUrl: importUrl,
        pat: importPat || undefined,
        branch: importBranch,
        replaceExisting: true,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/sandbox/projects", projectId] });
      queryClient.invalidateQueries({ queryKey: ["/api/sandbox/projects", projectId, "files"] });
      toast({ title: ar ? "تم استيراد المستودع" : "Repository imported" });
      setImportUrl("");
      setImportPat("");
    },
    onError: (err: Error) => {
      toast({ title: ar ? "خطأ" : "Error", description: err.message, variant: "destructive" });
    },
  });

  const pushMutation = useMutation({
    mutationFn: async () => {
      await beforePush?.();
      await apiRequest("POST", `/api/sandbox/projects/${projectId}/github/push`, {
        repoUrl: pushRepo || undefined,
        pat: pushPat || undefined,
        branch: pushBranch,
        commitMessage: commitMsg || "Save reviewed QIROX Build changes",
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/sandbox/projects", projectId, "github", "status"] });
      toast({ title: ar ? "تم الرفع بنجاح" : "Pushed successfully" });
      setCommitMsg("");
      setPushPat("");
    },
    onError: (err: Error) => {
      toast({ title: ar ? "خطأ" : "Error", description: err.message, variant: "destructive" });
    },
  });

  const safeImportMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/sandbox/projects/${projectId}/github/v2/import`, {
        repoUrl: importUrl,
        branch: importBranch,
        replaceExisting: true,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "تعذر استيراد المستودع");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/sandbox/projects", projectId] });
      queryClient.invalidateQueries({ queryKey: ["/api/sandbox/projects", projectId, "files"] });
      queryClient.invalidateQueries({ queryKey: gitReviewQueryKey });
      toast({ title: ar ? "تم استيراد المستودع" : "Repository imported" });
      setImportUrl("");
    },
    onError: (err: Error) => toast({ title: ar ? "خطأ" : "Error", description: err.message, variant: "destructive" }),
  });

  const safePushMutation = useMutation({
    mutationFn: async () => {
      const reviewedHash = queryClient.getQueryData<GitReview>(gitReviewQueryKey)?.reviewHash;
      if (!reviewedHash) throw new Error(ar ? "حدّث فرق الملفات وراجعه قبل الحفظ." : "Refresh and review the diff before saving.");
      await beforePush?.();
      const reviewResponse = await apiRequest("GET", `/api/sandbox/projects/${projectId}/github/v2/diff`, undefined);
      const latestReview = await reviewResponse.json().catch(() => ({}));
      if (!reviewResponse.ok) throw new Error(latestReview.error || "تعذر تحديث فرق الملفات");
      queryClient.setQueryData(gitReviewQueryKey, latestReview);
      if (latestReview.reviewHash !== reviewedHash) {
        throw new Error(ar ? "تغيّرت الملفات أثناء حفظ المحرر. راجع الفرق المحدّث ثم أعد المحاولة." : "Files changed while saving the editor. Review the refreshed diff before retrying.");
      }
      const res = await apiRequest("POST", `/api/sandbox/projects/${projectId}/github/v2/push`, {
        reviewHash: latestReview.reviewHash,
        confirmReview: true,
        commitMessage: commitMsg || "Save reviewed QIROX Build changes",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "تعذر حفظ التغييرات");
      return body;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/sandbox/projects", projectId, "github", "status"] });
      queryClient.invalidateQueries({ queryKey: gitReviewQueryKey });
      toast({
        title: ar ? "حُفظت التغييرات في فرع مراجعة" : "Changes saved to a review branch",
        description: data?.pullRequestUrl || data?.pullRequestWarning || undefined,
      });
      setCommitMsg("");
    },
    onError: (err: Error) => {
      toast({ title: ar ? "خطأ" : "Error", description: err.message, variant: "destructive" });
    },
  });

  const disconnectGitHubMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/deploy/github/oauth/disconnect", {});
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.message || "تعذر فصل GitHub");
    },
    onSuccess: async () => {
      await refetchGitHubConnection();
      toast({ title: ar ? "تم فصل GitHub" : "GitHub disconnected" });
    },
    onError: (err: Error) => toast({ title: ar ? "تعذر فصل GitHub" : "Could not disconnect GitHub", description: err.message, variant: "destructive" }),
  });

  if (adminOrderId) {
    return (
      <div className="flex flex-col h-full p-3 gap-4 overflow-y-auto">
        <div className="flex items-center gap-2">
          <SiGithub className="w-4 h-4" />
          <span className="text-sm font-medium">{ar ? "GitHub للمشروع" : "Project GitHub"}</span>
        </div>
        <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-2">
          <p className="text-xs font-medium truncate" dir="ltr">
            {adminCode?.repository?.owner}/{adminCode?.repository?.name}
          </p>
          <p className="text-[10px] text-muted-foreground" dir="ltr">
            {adminCode?.branch || "main"} · {adminCode?.head?.shortSha || "—"}
          </p>
        </div>
        <div className="space-y-2">
          <Button
            variant="outline"
            className="w-full text-xs"
            onClick={() => {
              const message = ar
                ? "ستستبدل المزامنة الملفات المحلية بآخر نسخة من GitHub وقد تلغي تعديلات غير مرفوعة. هل تريد المتابعة؟"
                : "Sync will replace local files with the latest GitHub version and may discard unpushed edits. Continue?";
              if (window.confirm(message)) adminSyncMutation.mutate();
            }}
            disabled={adminSyncMutation.isPending}
            data-testid="button-admin-workspace-sync"
          >
            {adminSyncMutation.isPending ? <Loader2 className="w-4 h-4 me-2 animate-spin" /> : <GitBranch className="w-4 h-4 me-2" />}
            {ar ? "مزامنة من GitHub" : "Sync from GitHub"}
          </Button>
          <Textarea
            value={commitMsg}
            onChange={(e) => setCommitMsg(e.target.value)}
            placeholder={ar ? "رسالة التحديث (اختياري)" : "Update message (optional)"}
            className="min-h-[58px] text-xs resize-none"
            data-testid="input-admin-workspace-commit-message"
          />
          <Button
            className="w-full text-xs"
            onClick={() => adminPushMutation.mutate()}
            disabled={adminPushMutation.isPending}
            data-testid="button-admin-workspace-push"
          >
            {adminPushMutation.isPending ? <Loader2 className="w-4 h-4 me-2 animate-spin" /> : <Upload className="w-4 h-4 me-2" />}
            {ar ? "رفع التعديلات وحفظ نسخة حماية" : "Push changes with safety backup"}
          </Button>
        </div>
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-[10px] leading-5 text-emerald-800">
          {ar
            ? "كل رفع ينشئ نسخة حماية من آخر Commit قبل حفظ التعديلات. استخدم Shell للاستعراض والتشغيل، أو المحرر لتعديل الملفات."
            : "Every push creates a backup ref from the last commit before saving changes. Use Shell to inspect/run commands, or the editor to modify files."}
        </div>
      </div>
    );
  }

  if (featureFlagsLoading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        {ar ? "جارٍ التحقق من إعدادات GitHub الآمنة…" : "Checking safe GitHub settings…"}
      </div>
    );
  }

  if (featureFlagsError || !safeGitHubEnabled) {
    return (
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-center gap-2">
          <SiGithub className="h-4 w-4" />
          <span className="text-sm font-medium">GitHub</span>
        </div>
        <div className="rounded-xl border border-border bg-muted/20 p-4 text-sm leading-6 text-muted-foreground">
          {featureFlagsError
            ? (ar ? "تعذر التحقق من حالة GitHub الآمنة. لم يتم تفعيل أي رفع." : "Could not verify the safe GitHub setting. No push was enabled.")
            : (ar ? "مسار GitHub الآمن قيد الفحص في هذه البيئة. لم يتم تغيير المستودع أو نشر المشروع." : "The safe GitHub flow is still being verified in this environment. No repository was changed or deployed.")}
        </div>
      </div>
    );
  }

  if (!adminOrderId) {
    const isConnected = Boolean(githubConnection?.connected);
    const currentRepo = String(workspaceProject?.githubRepo || "");
    return (
      <div className="flex h-full flex-col gap-4 overflow-y-auto p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <SiGithub className="h-5 w-5" />
            <div>
              <p className="text-sm font-semibold">{ar ? "مستودع المشروع" : "Project repository"}</p>
              <p className="text-xs text-muted-foreground">{ar ? "كل مساحة عمل لها مستودعها المستقل" : "This workspace uses its own repository"}</p>
            </div>
          </div>
          <Badge variant={isConnected ? "default" : "secondary"}>
            {isConnected ? (githubConnection?.login ? `@${githubConnection.login}` : (ar ? "متصل" : "Connected")) : (ar ? "غير متصل" : "Not connected")}
          </Badge>
        </div>

        <div className="rounded-xl border border-border bg-background p-3">
          {currentRepo ? (
            <a
              href={currentRepo}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-between gap-2 text-sm font-medium hover:underline"
              dir="ltr"
            >
              <span className="truncate">{currentRepo.replace(/\.git$/, "")}</span>
              <ExternalLink className="h-4 w-4 shrink-0" />
            </a>
          ) : (
            <p className="text-sm text-muted-foreground">{ar ? "لم يتم ربط مستودع بهذا المشروع بعد." : "No repository is linked to this workspace yet."}</p>
          )}
          <p className="mt-2 text-xs text-muted-foreground" dir="ltr">
            {ar ? "الفرع الأساسي" : "Base branch"}: {workspaceProject?.githubBranch || "main"}
            {gitReview?.workingBranch ? ` · ${ar ? "فرع المراجعة" : "Review branch"}: ${gitReview.workingBranch}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {!isConnected ? (
            <Button
              size="sm"
              onClick={() => {
                const returnTo = `${window.location.pathname}${window.location.search}`;
                window.location.assign(`/api/deploy/github/oauth/start?returnTo=${encodeURIComponent(returnTo)}`);
              }}
              disabled={!githubOAuthAvailable?.available}
            >
              <SiGithub className="me-2 h-4 w-4" />
              {ar ? "اتصال GitHub" : "Connect GitHub"}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={() => disconnectGitHubMutation.mutate()}
              disabled={disconnectGitHubMutation.isPending}
            >
              {disconnectGitHubMutation.isPending && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {ar ? "فصل الحساب" : "Disconnect"}
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => refreshGitReview()} disabled={reviewLoading}>
            {reviewLoading ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <RefreshCw className="me-2 h-4 w-4" />}
            {ar ? "تحديث الفرق" : "Refresh diff"}
          </Button>
        </div>

        {!githubOAuthAvailable?.available && (
          <div className="rounded-lg border border-amber-300/70 bg-amber-50/50 p-3 text-xs leading-5 text-amber-900 dark:bg-amber-950/20 dark:text-amber-200">
            {ar ? "اتصال GitHub الخاص بالتطبيق غير مهيأ بعد. لن نطلب منك رمزًا شخصيًا؛ يحتاج مسؤول النظام إلى إعداد OAuth عبر الأسرار الآمنة." : "App-level GitHub OAuth is not configured. We will not ask for a personal token; a system administrator must configure OAuth through secure secrets."}
          </div>
        )}

        {!currentRepo && (
          <div className="space-y-2 rounded-xl border border-border p-3">
            <h4 className="text-xs font-semibold">{ar ? "ربط مستودع موجود" : "Link an existing repository"}</h4>
            <Input
              placeholder="https://github.com/owner/repository"
              value={importUrl}
              onChange={(event) => setImportUrl(event.target.value)}
              dir="ltr"
              className="text-sm"
            />
            <div className="flex gap-2">
              <Input
                placeholder={ar ? "الفرع الأساسي" : "Base branch"}
                value={importBranch}
                onChange={(event) => setImportBranch(event.target.value)}
                dir="ltr"
                className="max-w-40 text-sm"
              />
              <Button
                size="sm"
                className="flex-1"
                disabled={!importUrl.trim() || safeImportMutation.isPending}
                onClick={() => {
                  const message = ar
                    ? "سيستبدل الربط ملفات مساحة العمل الحالية بنسخة المستودع. هل تريد المتابعة؟"
                    : "Linking this repository replaces the current workspace files with its contents. Continue?";
                  if (window.confirm(message)) safeImportMutation.mutate();
                }}
              >
                {safeImportMutation.isPending ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Download className="me-2 h-4 w-4" />}
                {ar ? "استيراد وربط" : "Import and link"}
              </Button>
            </div>
          </div>
        )}

        <div className="rounded-xl border border-border p-3">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-700" />
              <h4 className="text-sm font-semibold">{ar ? "مراجعة الملفات قبل الحفظ" : "Review changes before saving"}</h4>
            </div>
            <Badge variant="outline">{gitReview?.files?.length || 0} {ar ? "ملف" : "files"}</Badge>
          </div>
          {gitReview?.blocked?.length ? (
            <div className="mb-3 rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-900 dark:bg-red-950/20 dark:text-red-200">
              <p className="mb-2 font-semibold">{ar ? "أوقف الفحص الحفظ لهذه العناصر:" : "Saving is blocked for these items:"}</p>
              {gitReview.blocked.map((issue, index) => (
                <p key={`${issue.path}-${index}`} dir="auto">
                  {issue.path && <span className="font-mono">{issue.path}: </span>}{issue.reason}
                </p>
              ))}
            </div>
          ) : gitReview?.isClean ? (
            <p className="py-4 text-center text-xs text-muted-foreground">{ar ? "لا توجد تغييرات غير محفوظة." : "There are no uncommitted changes."}</p>
          ) : gitReview?.diff ? (
            <pre className="max-h-72 overflow-auto rounded-lg bg-muted/40 p-3 text-[11px] leading-5" dir="ltr">{gitReview.diff}</pre>
          ) : (
            <p className="py-4 text-center text-xs text-muted-foreground">{reviewLoading ? (ar ? "جارٍ فحص الملفات…" : "Checking files…") : (ar ? "اربط مستودعًا أو حدّث الفرق لبدء المراجعة." : "Link a repository or refresh the diff to review changes.")}</p>
          )}
          {gitReview?.files?.length ? (
            <div className="mt-3 space-y-1 border-t border-border pt-3">
              {gitReview.files.map((file, index) => (
                <div key={`${file.path}-${index}`} className="flex items-center gap-2 text-xs" dir="ltr">
                  <Badge variant={file.status === "deleted" ? "destructive" : "secondary"}>{file.status}</Badge>
                  <span className="truncate font-mono">{file.path}</span>
                </div>
              ))}
            </div>
          ) : null}
          <Textarea
            value={commitMsg}
            onChange={(event) => setCommitMsg(event.target.value)}
            placeholder={ar ? "وصف مختصر للتغييرات (اختياري)" : "Short change summary (optional)"}
            className="mt-3 min-h-16 text-sm"
          />
          <Button
            className="mt-3 w-full"
            disabled={!isConnected || !currentRepo || !gitReview?.canPush || safePushMutation.isPending}
            onClick={() => {
              const message = ar
                ? "سيُحفظ الفرق الذي راجعته في فرع منفصل ويُفتح كطلب مراجعة مسودة. لن يتم النشر إلى العملاء. هل تريد المتابعة؟"
                : "The reviewed diff will be saved to a separate branch and opened as a draft pull request. This will not deploy to customers. Continue?";
              if (window.confirm(message)) safePushMutation.mutate();
            }}
          >
            {safePushMutation.isPending ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Upload className="me-2 h-4 w-4" />}
            {ar ? "حفظ في فرع مراجعة" : "Save to review branch"}
          </Button>
          <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
            {ar ? "لا يتم الدفع إلى الفرع الأساسي ولا يبدأ نشر تلقائي؛ كل الحفظ ينتظر المراجعة." : "Nothing is pushed to the base branch or auto-deployed; saved work waits for review."}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full p-3 gap-4 overflow-y-auto">
      <div className="flex items-center gap-2">
        <SiGithub className="w-4 h-4" />
        <span className="text-sm font-medium">GitHub</span>
      </div>

      <div className="space-y-2">
        <h4 className="text-xs font-medium text-muted-foreground uppercase">
          {ar ? "استيراد مستودع" : "Import Repository"}
        </h4>
        <Input
          placeholder="https://github.com/user/repo.git"
          value={importUrl}
          onChange={(e) => setImportUrl(e.target.value)}
          className="h-7 text-xs font-mono"
          data-testid="input-import-url"
        />
        <Input
          placeholder={ar ? "Personal Access Token (اختياري)" : "PAT (optional)"}
          value={importPat}
          onChange={(e) => setImportPat(e.target.value)}
          type="password"
          className="h-7 text-xs"
          data-testid="input-import-pat"
        />
        <Input
          placeholder={ar ? "الفرع" : "Branch"}
          value={importBranch}
          onChange={(e) => setImportBranch(e.target.value)}
          className="h-7 text-xs"
        />
        <Button
          size="sm"
          className="w-full h-7 text-xs"
          onClick={() => {
            const message = ar
              ? "سيستبدل الاستيراد ملفات مساحة العمل الحالية. إذا فشل التحميل ستبقى النسخة الحالية محفوظة. هل تريد المتابعة؟"
              : "Import will replace the current workspace files. If cloning fails, the current files will be restored. Continue?";
            if (window.confirm(message)) importMutation.mutate();
          }}
          disabled={!importUrl.trim() || importMutation.isPending}
          data-testid="button-import-repo"
        >
          {importMutation.isPending ? <Loader2 className="w-3.5 h-3.5 me-1 animate-spin" /> : <Download className="w-3.5 h-3.5 me-1" />}
          {ar ? "استيراد" : "Import"}
        </Button>
      </div>

      <div className="border-t border-border" />

      <div className="space-y-2">
        <h4 className="text-xs font-medium text-muted-foreground uppercase">
          {ar ? "رفع إلى GitHub" : "Push to GitHub"}
        </h4>
        <Input
          placeholder="https://github.com/user/repo.git"
          value={pushRepo}
          onChange={(e) => setPushRepo(e.target.value)}
          className="h-7 text-xs font-mono"
          data-testid="input-push-url"
        />
        <Input
          placeholder="PAT"
          value={pushPat}
          onChange={(e) => setPushPat(e.target.value)}
          type="password"
          className="h-7 text-xs"
          data-testid="input-push-pat"
        />
        <Input
          placeholder={ar ? "الفرع" : "Branch"}
          value={pushBranch}
          onChange={(e) => setPushBranch(e.target.value)}
          className="h-7 text-xs"
        />
        <Textarea
          placeholder={ar ? "رسالة الـ Commit" : "Commit message"}
          value={commitMsg}
          onChange={(e) => setCommitMsg(e.target.value)}
          className="min-h-[50px] text-xs resize-none"
          data-testid="input-commit-message"
        />
        <Button
          size="sm"
          className="w-full h-7 text-xs"
          onClick={() => pushMutation.mutate()}
          disabled={pushMutation.isPending}
          data-testid="button-push-repo"
        >
          {pushMutation.isPending ? <Loader2 className="w-3.5 h-3.5 me-1 animate-spin" /> : <Upload className="w-3.5 h-3.5 me-1" />}
          {ar ? "رفع" : "Push"}
        </Button>
      </div>

      {(gitStatus || statusLoading) && (
        <>
          <div className="border-t border-border" />
          <div className="space-y-2">
            <h4 className="text-xs font-medium text-muted-foreground uppercase">
              {ar ? "حالة Git" : "Git Status"}
            </h4>
            {statusLoading ? (
              <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
            ) : gitStatus ? (
              <div className="space-y-1.5 text-xs">
                <div className="flex items-center gap-1.5">
                  <GitBranch className="w-3.5 h-3.5 text-muted-foreground" />
                  <span className="font-mono">{gitStatus.branch}</span>
                </div>
                {gitStatus.isClean ? (
                  <div className="flex items-center gap-1.5 text-green-500">
                    <CheckCircle className="w-3.5 h-3.5" />
                    <span>{ar ? "لا توجد تغييرات" : "Working tree clean"}</span>
                  </div>
                ) : (
                  <div className="space-y-1">
                    {gitStatus.modified?.length > 0 && (
                      <div className="flex items-center gap-1.5 text-yellow-500">
                        <FileWarning className="w-3.5 h-3.5" />
                        <span>{gitStatus.modified.length} {ar ? "ملف معدّل" : "modified"}</span>
                      </div>
                    )}
                    {gitStatus.created?.length > 0 && (
                      <div className="flex items-center gap-1.5 text-green-500">
                        <AlertCircle className="w-3.5 h-3.5" />
                        <span>{gitStatus.created.length} {ar ? "ملف جديد" : "new"}</span>
                      </div>
                    )}
                  </div>
                )}
                {gitStatus.lastCommits?.[0] && (
                  <div className="flex items-center gap-1.5 text-muted-foreground mt-1">
                    <GitCommit className="w-3.5 h-3.5" />
                    <span className="truncate">{gitStatus.lastCommits[0].hash} — {gitStatus.lastCommits[0].message}</span>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
