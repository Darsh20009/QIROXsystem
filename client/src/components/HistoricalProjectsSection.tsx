import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Clock3, Search, RefreshCw, Pencil, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";
import {
  fetchHistoricalProjects,
  HISTORICAL_PROJECTS_QUERY_KEY,
  type HistoricalProjectRecord,
  type HistoricalProjectsResponse,
} from "@/components/historical-projects";

type Props = {
  endpoint?: string;
  canEdit?: boolean;
  canManageProjectSubscriptions?: boolean;
  variant?: "section" | "tableRows";
  recordsOverride?: HistoricalProjectRecord[];
};

type EditForm = {
  projectName: string;
  sourceCode: string;
  projectType: string;
  relatedLabel: string;
  assignedLabel: string;
  contractAmount: string;
  sourceDateText: string;
  durationDays: string;
  subscriptionStatus: HistoricalProjectRecord["subscriptionStatus"];
  subscriptionExpiryText: string;
};

const emptyEditForm: EditForm = {
  projectName: "",
  sourceCode: "",
  projectType: "",
  relatedLabel: "",
  assignedLabel: "",
  contractAmount: "",
  sourceDateText: "",
  durationDays: "",
  subscriptionStatus: "unknown",
  subscriptionExpiryText: "",
};

function LoadingRows() {
  return <div className="space-y-2" aria-label="Loading completed projects">
    {[0, 1, 2].map((row) => <div key={row} className="h-20 animate-pulse rounded-2xl bg-black/[0.035]" />)}
  </div>;
}

export function HistoricalProjectsSection({
  endpoint = "/api/admin/projects/historical",
  canEdit = false,
  canManageProjectSubscriptions = false,
  variant = "section",
  recordsOverride,
}: Props) {
  const { lang, dir } = useI18n();
  const L = lang === "ar";
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [editingRecord, setEditingRecord] = useState<HistoricalProjectRecord | null>(null);
  const [editForm, setEditForm] = useState<EditForm>(emptyEditForm);
  const [saveError, setSaveError] = useState("");
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery<HistoricalProjectsResponse>({
    queryKey: [...HISTORICAL_PROJECTS_QUERY_KEY, endpoint],
    queryFn: () => fetchHistoricalProjects(endpoint),
    retry: false,
  });
  const editMutation = useMutation({
    mutationFn: async () => {
      if (!editingRecord) throw new Error(L ? "اختر مشروعاً أولاً" : "Choose a project first");
      const amount = editForm.contractAmount.trim();
      const days = editForm.durationDays.trim();
      const parsedAmount = amount ? Number(amount) : null;
      const parsedDays = days ? Number(days) : null;
      if (parsedAmount !== null && (!Number.isFinite(parsedAmount) || parsedAmount < 0 || parsedAmount > 100_000_000)) {
        throw new Error(L ? "أدخل قيمة عقد صحيحة" : "Enter a valid contract amount");
      }
      if (parsedDays !== null && (!Number.isInteger(parsedDays) || parsedDays < 0 || parsedDays > 3650)) {
        throw new Error(L ? "أدخل مدة صحيحة بالأيام" : "Enter a valid duration in days");
      }
      const response = await fetch(`/api/admin/projects/historical/${editingRecord.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectName: editForm.projectName,
          sourceCode: editForm.sourceCode,
          projectType: editForm.projectType,
          relatedLabel: editForm.relatedLabel,
          assignedLabel: editForm.assignedLabel,
          contractAmount: parsedAmount,
          sourceDateText: editForm.sourceDateText,
          durationDays: parsedDays,
          subscriptionStatus: editForm.subscriptionStatus,
          subscriptionExpiryText: editForm.subscriptionExpiryText,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || (L ? "تعذر حفظ التعديل" : "Could not save changes"));
      return body;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: HISTORICAL_PROJECTS_QUERY_KEY });
      setEditingRecord(null);
      setSaveError("");
    },
    onError: (error: Error) => setSaveError(error.message),
  });

  const openEditor = (record: HistoricalProjectRecord) => {
    setEditingRecord(record);
    setSaveError("");
    setEditForm({
      projectName: record.projectName || "",
      sourceCode: record.sourceCode || "",
      projectType: record.projectType || "",
      relatedLabel: record.relatedLabel || "",
      assignedLabel: record.assignedLabel || "",
      contractAmount: record.contractAmount === null ? "" : String(record.contractAmount),
      sourceDateText: record.sourceDateText || "",
      durationDays: record.durationDays === null ? "" : String(record.durationDays),
      subscriptionStatus: record.subscriptionStatus || "unknown",
      subscriptionExpiryText: record.subscriptionExpiryText || "",
    });
  };
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tab") === "historical") {
      document.getElementById(variant === "tableRows" ? "project-orders-table" : "historical-projects")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [variant]);

  const searchResults = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    if (!needle) return data?.records || [];
    return (data?.records || []).filter((record) =>
      [record.projectName, record.sourceCode, record.projectType, record.projectStage, record.relatedLabel]
        .some((value) => value?.toLocaleLowerCase().includes(needle)),
    );
  }, [data?.records, search]);
  const records = recordsOverride ?? searchResults;

  const editorDialog = (
    <Dialog
      open={!!editingRecord}
      onOpenChange={(open) => {
        if (!open && !editMutation.isPending) setEditingRecord(null);
      }}
    >
      <DialogContent dir={dir} className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{L ? "تعديل بيانات المشروع" : "Edit project details"}</DialogTitle>
          <DialogDescription>
            {L
              ? "تُحفظ التعديلات في قائمة المشاريع. لا تغيّر هذه البيانات تحصيلًا ماليًا أو اشتراكًا تجاريًا."
              : "Changes are saved in the project list. They do not create a payment or a live subscription."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <EditField label={L ? "اسم المشروع" : "Project name"} className="sm:col-span-2">
            <Input value={editForm.projectName} maxLength={160} onChange={(event) => setEditForm((current) => ({ ...current, projectName: event.target.value }))} />
          </EditField>
          <EditField label={L ? "رمز المصدر" : "Source code"}>
            <Input value={editForm.sourceCode} maxLength={40} onChange={(event) => setEditForm((current) => ({ ...current, sourceCode: event.target.value }))} />
          </EditField>
          <EditField label={L ? "نوع المشروع" : "Project type"}>
            <Input value={editForm.projectType} maxLength={120} onChange={(event) => setEditForm((current) => ({ ...current, projectType: event.target.value }))} />
          </EditField>
          <EditField label={L ? "التفاصيل كما وردت" : "Source details"}>
            <Input value={editForm.relatedLabel} maxLength={200} onChange={(event) => setEditForm((current) => ({ ...current, relatedLabel: event.target.value }))} />
          </EditField>
          <EditField label={L ? "المكلّفون كما وردوا" : "Assigned staff as listed"}>
            <Input value={editForm.assignedLabel} maxLength={200} onChange={(event) => setEditForm((current) => ({ ...current, assignedLabel: event.target.value }))} />
          </EditField>
          <EditField label={L ? "قيمة العقد دون عملة" : "Contract amount (currency unknown)"}>
            <Input inputMode="decimal" value={editForm.contractAmount} onChange={(event) => setEditForm((current) => ({ ...current, contractAmount: event.target.value }))} placeholder={L ? "اتركه فارغاً إن لم يُذكر" : "Leave blank if not provided"} />
          </EditField>
          <EditField label={L ? "التاريخ كما ورد دون إضافة سنة" : "Source date, without adding a year"}>
            <Input value={editForm.sourceDateText} maxLength={80} onChange={(event) => setEditForm((current) => ({ ...current, sourceDateText: event.target.value }))} />
          </EditField>
          <EditField label={L ? "مدة الاشتراك بالأيام" : "Subscription duration in days"}>
            <Input inputMode="numeric" value={editForm.durationDays} onChange={(event) => setEditForm((current) => ({ ...current, durationDays: event.target.value }))} placeholder={L ? "اختياري" : "Optional"} />
          </EditField>
          <EditField label={L ? "حالة الاشتراك المسجلة" : "Recorded subscription status"}>
            <Select value={editForm.subscriptionStatus} onValueChange={(value: EditForm["subscriptionStatus"]) => setEditForm((current) => ({ ...current, subscriptionStatus: value }))}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="active">{L ? "نشط وفق السجل" : "Active in record"}</SelectItem>
                <SelectItem value="expired">{L ? "منتهٍ وفق السجل" : "Expired in record"}</SelectItem>
                <SelectItem value="not_started">{L ? "لم يبدأ وفق السجل" : "Not started in record"}</SelectItem>
                <SelectItem value="unknown">{L ? "غير محدد" : "Unspecified"}</SelectItem>
              </SelectContent>
            </Select>
          </EditField>
          <EditField label={L ? "تاريخ الانتهاء كما ورد بلا سنة" : "Recorded expiry text, without a year"} className="sm:col-span-2">
            <Textarea value={editForm.subscriptionExpiryText} maxLength={80} onChange={(event) => setEditForm((current) => ({ ...current, subscriptionExpiryText: event.target.value }))} rows={2} />
          </EditField>
        </div>
        {saveError && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">{saveError}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setEditingRecord(null)} disabled={editMutation.isPending}>{L ? "إلغاء" : "Cancel"}</Button>
          <Button onClick={() => editMutation.mutate()} disabled={editMutation.isPending} className="gap-2">
            {editMutation.isPending ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {editMutation.isPending ? (L ? "جارٍ الحفظ" : "Saving") : (L ? "حفظ التعديلات" : "Save changes")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );

  if (variant === "tableRows") {
    return (
      <>
        {records.map((record) => (
          <tr key={record.id} className="border-b border-black/[0.03] hover:bg-black/[0.02]" data-testid={`row-completed-project-${record.id}`}>
            <td className="p-4">
              <p className="text-sm font-mono font-bold text-black">
                {record.sourceCode ? (record.sourceCode.startsWith("#") ? record.sourceCode : `#${record.sourceCode}`) : "—"}
              </p>
            </td>
            <td className="p-4">
              <p className="text-sm font-semibold text-black">{record.projectName}</p>
              <p className="mt-0.5 text-[10px] text-black/45">{record.projectType || "—"}{record.relatedLabel ? ` · ${record.relatedLabel}` : ""}</p>
            </td>
            {canManageProjectSubscriptions && (
              <td className="p-4 align-top text-xs text-black/55">
                <span>
                  {record.subscriptionStatus === "active"
                    ? (L ? "نشط في السجل" : "Active in source")
                    : record.subscriptionStatus === "expired"
                      ? (L ? "منتهٍ" : "Expired")
                      : record.subscriptionStatus === "not_started"
                        ? (L ? "لم يبدأ" : "Not started")
                        : (L ? "غير محدد" : "Unspecified")}
                </span>
                {record.subscriptionExpiryText && <p className="mt-1 text-[10px] text-black/35">{L ? "الانتهاء كما ورد:" : "Expiry as listed:"} {record.subscriptionExpiryText}</p>}
              </td>
            )}
            <td className="p-4"><span className="rounded-full border border-emerald-800/15 bg-emerald-50 px-2.5 py-1 text-xs text-emerald-800">{L ? "مكتمل" : "Completed"}</span></td>
            <td className="p-4 text-xs text-black/55">{record.assignedLabel || (L ? "غير محدد" : "Unspecified")}</td>
            <td className="p-4 text-sm font-semibold text-black/70">
              {record.contractAmount === null ? "—" : record.contractAmount.toLocaleString()}
              {record.contractAmount !== null && <p className="mt-0.5 text-[9px] font-normal text-black/35">{L ? "قيمة عقد · العملة غير محددة" : "Contract value · currency unknown"}</p>}
            </td>
            <td className="p-4 text-xs text-black/40">{record.sourceDateText || "—"}</td>
            <td className="p-4 text-left">
              {canEdit && <Button size="sm" variant="outline" className="h-8" onClick={() => openEditor(record)}>{L ? "تعديل" : "Edit"}</Button>}
            </td>
          </tr>
        ))}
        {editorDialog}
      </>
    );
  }

  return (
    <section id="historical-projects" className="space-y-4" dir={dir} data-testid="historical-projects-section">
      <div className="overflow-hidden rounded-3xl border border-slate-900/10 bg-[#f4f6f8]">
        <div className="flex flex-col gap-4 border-b border-slate-900/[0.07] px-5 py-5 md:flex-row md:items-end md:justify-between md:px-7">
          <div className="max-w-2xl">
            <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-600">
              <CheckCircle2 className="h-4 w-4" />
              {L ? "مشاريع تم تسليمها" : "Delivered projects"}
            </div>
            <h2 className="text-xl font-black tracking-tight text-slate-900">
              {L ? "مشاريع مكتملة" : "Completed projects"}
            </h2>
            <p className="mt-1 text-xs leading-5 text-slate-600">
              {L
                ? "تعرض المشاريع المعتمدة كمكتملة وفق حالة التسليم. قيمة العقد ليست إيراداً محصلاً، والعملة غير مؤكدة."
                : "Approved projects are shown as completed when delivery is confirmed. Contract values are not collected revenue, and the currency is unverified."}
            </p>
          </div>
          {data?.enabled && (
            <div className="grid grid-cols-2 gap-2 md:min-w-[330px]">
              <div className="rounded-2xl bg-[#182b43] px-4 py-3 text-white">
                <p className="text-[10px] text-white/65">{L ? "المشاريع المكتملة" : "Completed projects"}</p>
                <p className="mt-0.5 text-2xl font-black">{data.records.filter((record) => record.deliveryStatus === "completed").length}</p>
                <p className="text-[10px] text-white/60">{L ? "بحالة تسليم مؤكدة" : "delivery confirmed"}</p>
              </div>
              <div className="rounded-2xl border border-slate-900/10 bg-white px-4 py-3">
                <p className="text-[10px] text-slate-600">{L ? "إجمالي قيمة العقود" : "Total contract value"}</p>
                <p className="mt-0.5 text-xl font-black text-slate-900">{data.contractValueTotal.toLocaleString()}</p>
                <p className="text-[10px] text-slate-500">{L ? "العملة غير مؤكدة · ليست إيراداً محصلاً" : "Currency unverified · not collected revenue"}</p>
              </div>
            </div>
          )}
        </div>

        <div className="p-4 md:p-6">
          {isLoading ? <LoadingRows /> : null}
          {isError && (
            <div className="flex flex-col gap-3 rounded-2xl border border-rose-900/10 bg-rose-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex gap-3">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-800" />
                <div>
                  <p className="text-sm font-bold text-slate-900">{L ? "تعذر تحميل المشاريع" : "Projects could not be loaded"}</p>
                  <p className="mt-1 text-xs text-slate-600">{error instanceof Error ? error.message : (L ? "تحقق من الاتصال والصلاحية ثم أعد المحاولة." : "Check access and connectivity, then try again.")}</p>
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching} className="gap-2 self-start">
                <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
                {L ? "إعادة المحاولة" : "Retry"}
              </Button>
            </div>
          )}
          {!isLoading && !isError && data?.enabled && (
            <>
              <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-slate-600">
                   {L ? `${records.length} من ${data.recordCount} مشروع` : `${records.length} of ${data.recordCount} projects`}
                  <span className="mx-2 text-slate-300">/</span>
                   {data.missingContractAmountCount} {L ? "بلا قيمة عقد مسجلة" : "without a listed contract value"}
                </p>
                <div className="relative w-full sm:max-w-xs">
                  <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                   <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={L ? "ابحث بالاسم أو الرمز أو النوع أو المرحلة" : "Search name, code, type or stage"} className="h-9 rounded-xl border-slate-900/10 bg-white ps-9 text-xs" />
                </div>
              </div>
              {records.length ? (
                <div className="space-y-2">
                  {records.map((record) => (
                    <article key={record.id} className="rounded-2xl border border-slate-900/[0.08] bg-white px-4 py-4 transition-colors hover:border-slate-900/20 md:px-5" data-testid={`historical-project-${record.id}`}>
                      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-bold text-slate-900">{record.projectName}</h3>
                            {record.sourceCode && <span className="rounded-full bg-slate-100 px-2.5 py-1 font-mono text-[10px] text-slate-700">{record.sourceCode}</span>}
                            <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-semibold ${record.deliveryStatus === "completed" ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>
                              {record.deliveryStatus === "completed" ? <CheckCircle2 className="h-3 w-3" /> : <Clock3 className="h-3 w-3" />}
                              {record.deliveryStatus === "completed" ? (L ? "مكتمل" : "Completed") : (L ? "التسليم غير مؤكد" : "Delivery unconfirmed")}
                            </span>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">
                            {record.projectType && <span>{L ? "النوع:" : "Type:"} {record.projectType}</span>}
                            {record.relatedLabel && <span>{L ? "تفصيل:" : "Detail:"} {record.relatedLabel}</span>}
                            {record.assignedLabel && <span>{L ? "المكلّفون:" : "Assigned:"} {record.assignedLabel}</span>}
                          </div>
                          <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-slate-500">
                             {record.subscriptionText && (
                               <span>
                                 {L ? "الاشتراك كما ورد:" : "Subscription in source:"}{" "}
                                 {record.subscriptionStatus === "active"
                                   ? (L ? "نشط في السجل" : "Active in record")
                                   : record.subscriptionStatus === "expired"
                                     ? (L ? "منتهٍ في السجل" : "Expired in record")
                                     : record.subscriptionStatus === "not_started"
                                       ? (L ? "لم يبدأ وفق السجل" : "Not started in record")
                                       : (L ? "غير محدد" : "Unspecified")}
                                 {record.subscriptionExpiryText ? ` · ${L ? "الانتهاء:" : "expiry:"} ${record.subscriptionExpiryText}` : ""}
                               </span>
                             )}
                            {record.sourceDateText && <span>{L ? "التاريخ:" : "Date:"} {record.sourceDateText}</span>}
                          </div>
                           <p className="mt-1 text-[9px] text-slate-400">
                             {L ? "هذه بيانات الاشتراك كما سُجّلت؛ لا تنشئ تحصيلاً أو تجديداً تلقائياً." : "Recorded subscription details only; this does not create a charge or automatic renewal."}
                           </p>
                        </div>
                        <div className="shrink-0 rounded-xl bg-[#f4f6f8] px-3 py-2 md:min-w-[132px] md:text-end">
                          <p className="text-[10px] text-slate-500">{L ? "قيمة العقد" : "Contract value"}</p>
                          <p className="mt-0.5 text-sm font-black text-slate-900">{record.contractAmount === null ? (L ? "غير مذكورة" : "Not listed") : record.contractAmount.toLocaleString()}</p>
                          {record.contractAmount !== null && <p className="mt-0.5 text-[9px] leading-4 text-slate-500">{L ? "ليست دخلاً محصلاً · العملة غير مؤكدة" : "Not collected revenue · currency unverified"}</p>}
                           {canEdit && (
                             <Button variant="outline" size="sm" className="mt-2 h-8 gap-1.5 rounded-lg" onClick={() => openEditor(record)}>
                               <Pencil className="h-3.5 w-3.5" />
                               {L ? "تعديل" : "Edit"}
                             </Button>
                           )}
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-slate-900/15 bg-white/60 px-5 py-10 text-center">
                  <Search className="mx-auto h-5 w-5 text-slate-400" />
                  <p className="mt-2 text-sm font-semibold text-slate-800">{L ? "لا توجد سجلات مطابقة" : "No matching records"}</p>
                  <p className="mt-1 text-xs text-slate-500">{L ? "جرّب اسماً أو رمزاً أو نوعاً أو مرحلة أخرى." : "Try another name, code, type or stage."}</p>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {editorDialog}
    </section>
  );
}

function EditField({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={`space-y-1.5 ${className}`}>
      <Label className="text-xs text-slate-600">{label}</Label>
      {children}
    </div>
  );
}
