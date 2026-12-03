import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useI18n } from "@/lib/i18n";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertCircle, Check, ChevronDown, ChevronRight, Clock3, FileCode2,
  GitCompareArrows, Loader2, RotateCcw, Send, ShieldCheck, X,
} from "lucide-react";

interface ChangedFile {
  path: string;
  beforeExists: boolean;
  beforeContent: string;
  proposedContent: string;
}

interface Change {
  id: string;
  summary: string;
  status: "pending" | "applying" | "applied" | "rolled_back" | "discarded" | "apply_failed";
  files: ChangedFile[];
  commands: string[];
  config: Record<string, string>;
  createdAt: string;
  appliedAt?: string;
  applyError?: string;
}

interface BuildReviewPanelProps {
  projectId: string;
  beforeAction: () => Promise<void>;
  onFilesChanged: () => Promise<void>;
}

const changesKey = (projectId: string) => ["/api/sandbox/projects", projectId, "ai", "v2", "changes"];

function ErrorCopy({ message, ar }: { message: string; ar: boolean }) {
  const isConflict = /conflict|changed since|version|409/i.test(message);
  return (
    <div role="alert" className="mt-2 rounded-md border border-destructive/30 bg-destructive/5 p-2.5 text-[11px] leading-5">
      <div className="flex items-start gap-2 font-medium text-destructive">
        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>{ar ? "تعذر إكمال الإجراء" : "This action could not be completed"}</span>
      </div>
      <p className="mt-1 text-muted-foreground">
        {isConflict
          ? (ar ? "تغيّر أحد الملفات منذ إعداد الاقتراح. لم تُستبدل تعديلاتك؛ حدّث السجل وراجع الفرق قبل المحاولة مجدداً." : "A file changed after this proposal was prepared. Your edits were not replaced. Refresh the history and review the diff before trying again.")
          : message}
      </p>
    </div>
  );
}

export function BuildReviewPanel({ projectId, beforeAction, onFilesChanged }: BuildReviewPanelProps) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [prompt, setPrompt] = useState("");
  const [mode, setMode] = useState<"plan" | "edit">("edit");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [openFiles, setOpenFiles] = useState<Record<string, boolean>>({});
  const t = (en: string, arabic: string) => ar ? arabic : en;

  const changesQuery = useQuery<{ changes: Change[] }>({
    queryKey: changesKey(projectId),
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/sandbox/projects/${projectId}/ai/v2/changes`);
      return res.json();
    },
  });

  const refreshChanges = () => queryClient.invalidateQueries({ queryKey: changesKey(projectId) });
  const proposeMutation = useMutation({
    mutationFn: async () => {
      await beforeAction();
      const res = await apiRequest("POST", `/api/sandbox/projects/${projectId}/ai/v2/propose`, { prompt: prompt.trim(), mode });
      return (await res.json() as { change: Change }).change;
    },
    onSuccess: (change) => {
      setPrompt("");
      setExpanded((prev) => ({ ...prev, [change.id]: true }));
      void refreshChanges();
      toast({ title: t("Proposal ready to review", "أصبح الاقتراح جاهزاً للمراجعة") });
    },
  });

  const applyMutation = useMutation({
    mutationFn: async (changeId: string) => {
      await beforeAction();
      const res = await apiRequest("POST", `/api/sandbox/projects/${projectId}/ai/v2/changes/${changeId}/apply`);
      return (await res.json() as { change: Change }).change;
    },
    onSuccess: async () => {
      void refreshChanges();
      try {
        await onFilesChanged();
        toast({ title: t("Approved changes are now in the workspace", "تم اعتماد التغييرات في مساحة العمل") });
      } catch {
        toast({ title: t("Changes applied; open files could not be refreshed", "تم التطبيق، لكن تعذر تحديث الملفات المفتوحة"), variant: "destructive" });
      }
    },
  });

  const discardMutation = useMutation({
    mutationFn: async (changeId: string) => {
      const res = await apiRequest("POST", `/api/sandbox/projects/${projectId}/ai/v2/changes/${changeId}/discard`);
      return (await res.json() as { change: Change }).change;
    },
    onSuccess: () => { void refreshChanges(); toast({ title: t("Proposal dismissed", "تم رفض الاقتراح") }); },
  });

  const rollbackMutation = useMutation({
    mutationFn: async (changeId: string) => {
      await beforeAction();
      const res = await apiRequest("POST", `/api/sandbox/projects/${projectId}/ai/v2/changes/${changeId}/rollback`);
      return (await res.json() as { change: Change }).change;
    },
    onSuccess: async () => {
      void refreshChanges();
      try {
        await onFilesChanged();
        toast({ title: t("Applied change was rolled back", "تم التراجع عن التغيير") });
      } catch {
        toast({ title: t("Rollback completed; open files could not be refreshed", "اكتمل التراجع، لكن تعذر تحديث الملفات المفتوحة"), variant: "destructive" });
      }
    },
  });

  const mutationError = proposeMutation.error || applyMutation.error || discardMutation.error || rollbackMutation.error;
  const busy = proposeMutation.isPending || applyMutation.isPending || discardMutation.isPending || rollbackMutation.isPending;
  const statusLabel: Record<Change["status"], string> = {
    pending: t("Awaiting review", "بانتظار المراجعة"),
    applying: t("Applying", "جارٍ التطبيق"),
    applied: t("Applied", "تم التطبيق"),
    rolled_back: t("Rolled back", "تم التراجع"),
    discarded: t("Dismissed", "مرفوض"),
    apply_failed: t("Needs attention", "يتطلب الانتباه"),
  };
  const statusClass: Record<Change["status"], string> = {
    pending: "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
    applying: "border-primary/30 bg-primary/5 text-primary",
    applied: "border-emerald-600/25 bg-emerald-600/10 text-emerald-700 dark:text-emerald-400",
    rolled_back: "border-border bg-muted text-muted-foreground",
    discarded: "border-border bg-muted text-muted-foreground",
    apply_failed: "border-destructive/30 bg-destructive/5 text-destructive",
  };

  return (
    <div className="flex h-full min-h-0 flex-col" dir={ar ? "rtl" : "ltr"}>
      <div className="shrink-0 border-b border-border p-3">
        <div className="mb-2 flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-md border border-primary/20 bg-primary/5 text-primary">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xs font-semibold">{t("Build review", "مراجعة البناء")}</h2>
            <p className="text-[10px] text-muted-foreground">{t("You decide what reaches the workspace.", "أنت تقرر ما يدخل مساحة العمل.")}</p>
          </div>
        </div>
        <div className="mb-2 grid grid-cols-2 rounded-md border border-border bg-muted/40 p-0.5" role="group" aria-label={t("Proposal mode", "وضع الاقتراح")}>
          <button type="button" onClick={() => setMode("edit")} aria-pressed={mode === "edit"} className={`rounded px-2 py-1.5 text-[11px] transition-colors motion-reduce:transition-none ${mode === "edit" ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
            {t("Edit proposal", "اقتراح تعديل")}
          </button>
          <button type="button" onClick={() => setMode("plan")} aria-pressed={mode === "plan"} className={`rounded px-2 py-1.5 text-[11px] transition-colors motion-reduce:transition-none ${mode === "plan" ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
            {t("Plan only", "خطة فقط")}
          </button>
        </div>
        <Textarea
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder={t("Describe what should change…", "صف التغيير المطلوب…")}
          aria-label={t("Build request", "طلب البناء")}
          className="min-h-[72px] resize-y text-xs leading-5"
          maxLength={8000}
        />
        <p className="mt-1.5 text-[10px] leading-4 text-muted-foreground">
          {mode === "plan"
            ? t("Plan mode prepares a review only; it does not write files.", "وضع الخطة للمراجعة فقط، ولا يكتب أي ملفات.")
            : t("Nothing changes until you approve. Suggested commands are never run automatically.", "لن يتغير شيء قبل موافقتك. لن تُشغّل الأوامر المقترحة تلقائياً.")}
        </p>
        <Button type="button" size="sm" className="mt-2 w-full" onClick={() => proposeMutation.mutate()} disabled={!prompt.trim() || busy}>
          {proposeMutation.isPending ? <Loader2 className="me-2 h-3.5 w-3.5 animate-spin" /> : <Send className="me-2 h-3.5 w-3.5" />}
          {proposeMutation.isPending ? t("Preparing review…", "جارٍ إعداد المراجعة…") : t("Prepare for review", "إعداد للمراجعة")}
        </Button>
        {proposeMutation.error && <ErrorCopy message={proposeMutation.error.message} ar={ar} />}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[11px] font-semibold">{t("Change history", "سجل التغييرات")}</h3>
          {changesQuery.data?.changes && <span className="font-mono text-[10px] text-muted-foreground">{changesQuery.data.changes.length}</span>}
        </div>
        {changesQuery.isLoading ? (
          <div className="space-y-2" aria-label={t("Loading change history", "جارٍ تحميل سجل التغييرات")} aria-busy="true">
            {[0, 1, 2].map((item) => <div key={item} className="h-[68px] animate-pulse rounded-md border border-border bg-muted/50 motion-reduce:animate-none" />)}
          </div>
        ) : changesQuery.isError ? (
          <div role="alert" className="rounded-md border border-destructive/25 bg-destructive/5 p-3 text-center">
            <AlertCircle className="mx-auto mb-1.5 h-4 w-4 text-destructive" />
            <p className="text-[11px] text-muted-foreground">{t("History could not be loaded.", "تعذر تحميل سجل التغييرات.")}</p>
            <Button variant="outline" size="sm" className="mt-2 h-7 text-[10px]" onClick={() => void changesQuery.refetch()}>{t("Try again", "إعادة المحاولة")}</Button>
          </div>
        ) : !changesQuery.data?.changes?.length ? (
          <div className="rounded-md border border-dashed border-border px-3 py-6 text-center">
            <GitCompareArrows className="mx-auto mb-2 h-5 w-5 text-muted-foreground/70" />
            <p className="text-[11px] font-medium">{t("A careful first step", "خطوة أولى محسوبة")}</p>
            <p className="mt-1 text-[10px] leading-4 text-muted-foreground">{t("Prepare a proposal to inspect file changes before anything is applied.", "أعد اقتراحاً لمعاينة تغييرات الملفات قبل تطبيق أي شيء.")}</p>
          </div>
        ) : (
          <div className="space-y-2">
            {changesQuery.data.changes.map((change) => {
              const isExpanded = Boolean(expanded[change.id]);
              return (
                <article key={change.id} className="overflow-hidden rounded-md border border-border bg-card">
                  <button type="button" className="flex w-full items-start gap-2 p-2.5 text-start hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" onClick={() => setExpanded((prev) => ({ ...prev, [change.id]: !prev[change.id] }))} aria-expanded={isExpanded} aria-controls={`change-${change.id}`}>
                    {isExpanded ? <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                    <span className="min-w-0 flex-1">
                      <span className="block line-clamp-2 text-[11px] font-medium leading-4">{change.summary}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[9px] text-muted-foreground">
                        <span className={`rounded border px-1.5 py-0.5 ${statusClass[change.status]}`}>{statusLabel[change.status]}</span>
                        <span>{change.files.length} {t("files", "ملفات")}</span>
                        <span className="inline-flex items-center gap-0.5"><Clock3 className="h-2.5 w-2.5" />{new Intl.DateTimeFormat(ar ? "ar" : "en", { dateStyle: "short", timeStyle: "short" }).format(new Date(change.createdAt))}</span>
                      </span>
                    </span>
                  </button>
                  {isExpanded && (
                    <div id={`change-${change.id}`} className="space-y-2 border-t border-border p-2.5">
                      <div className="space-y-1.5">
                        {change.files.map((file, index) => {
                          const fileKey = `${change.id}:${index}`;
                          const fileOpen = Boolean(openFiles[fileKey]);
                          return (
                            <section key={fileKey} className="overflow-hidden rounded border border-border bg-muted/20">
                              <button type="button" className="flex w-full items-center gap-1.5 px-2 py-1.5 text-start text-[10px] hover:bg-muted/50" onClick={() => setOpenFiles((prev) => ({ ...prev, [fileKey]: !prev[fileKey] }))} aria-expanded={fileOpen}>
                                {fileOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                                <FileCode2 className="h-3 w-3 shrink-0 text-muted-foreground" />
                                <span dir="ltr" className="truncate font-mono">{file.path}</span>
                              </button>
                              {fileOpen && (
                                <div className="grid min-w-0 border-t border-border md:grid-cols-2">
                                  <div className="min-w-0 border-b border-border md:border-b-0 md:border-e">
                                    <div className="bg-muted/50 px-2 py-1 text-[9px] font-semibold text-muted-foreground">{t("Before", "قبل")}</div>
                                    <pre dir="ltr" className="max-h-48 overflow-auto whitespace-pre-wrap break-words p-2 text-[9px] leading-4 text-muted-foreground">{file.beforeExists ? (file.beforeContent || t("(empty file)", "(ملف فارغ)")) : t("(new file)", "(ملف جديد)")}</pre>
                                  </div>
                                  <div className="min-w-0">
                                    <div className="bg-emerald-600/10 px-2 py-1 text-[9px] font-semibold text-emerald-700 dark:text-emerald-400">{t("Proposed", "المقترح")}</div>
                                    <pre dir="ltr" className="max-h-48 overflow-auto whitespace-pre-wrap break-words p-2 text-[9px] leading-4">{file.proposedContent || t("(empty file)", "(ملف فارغ)")}</pre>
                                  </div>
                                </div>
                              )}
                            </section>
                          );
                        })}
                      </div>
                      {!!change.commands.length && (
                        <div className="rounded border border-border p-2">
                          <p className="mb-1 text-[9px] font-semibold text-muted-foreground">{t("Suggested commands · not run", "أوامر مقترحة · لن تُشغّل")}</p>
                          {change.commands.map((command, index) => <pre key={`${index}-${command}`} dir="ltr" className="overflow-x-auto whitespace-pre-wrap break-all py-0.5 font-mono text-[9px]">{command}</pre>)}
                        </div>
                      )}
                      {!!Object.keys(change.config).length && (
                        <div className="rounded border border-border p-2">
                          <p className="mb-1 text-[9px] font-semibold text-muted-foreground">{t("Configuration to review", "إعدادات للمراجعة")}</p>
                          {Object.entries(change.config).map(([key, value]) => <div key={key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2 py-0.5 text-[9px]"><span dir="ltr" className="truncate font-mono">{key}</span><span dir="ltr" className="truncate font-mono text-muted-foreground">{value}</span></div>)}
                        </div>
                      )}
                      {change.applyError && <ErrorCopy message={change.applyError} ar={ar} />}
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {change.status === "pending" && (
                          <>
                            <Button type="button" size="sm" className="h-7 flex-1 text-[10px]" disabled={busy} onClick={() => applyMutation.mutate(change.id)}>
                              {applyMutation.isPending && applyMutation.variables === change.id ? <Loader2 className="me-1 h-3 w-3 animate-spin" /> : <Check className="me-1 h-3 w-3" />}
                              {t("Approve", "اعتماد")}
                            </Button>
                            <Button type="button" variant="outline" size="sm" className="h-7 flex-1 text-[10px]" disabled={busy} onClick={() => discardMutation.mutate(change.id)}>
                              {discardMutation.isPending && discardMutation.variables === change.id ? <Loader2 className="me-1 h-3 w-3 animate-spin" /> : <X className="me-1 h-3 w-3" />}
                              {t("Reject", "رفض")}
                            </Button>
                          </>
                        )}
                        {change.status === "applied" && (
                          <Button type="button" variant="outline" size="sm" className="h-7 text-[10px]" disabled={busy} onClick={() => rollbackMutation.mutate(change.id)}>
                            {rollbackMutation.isPending && rollbackMutation.variables === change.id ? <Loader2 className="me-1 h-3 w-3 animate-spin" /> : <RotateCcw className="me-1 h-3 w-3" />}
                            {t("Undo approved change", "التراجع عن التغيير")}
                          </Button>
                        )}
                      </div>
                      {mutationError && (
                        <ErrorCopy message={mutationError.message} ar={ar} />
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
