import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Clock3, Search, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n";
import {
  fetchHistoricalProjects,
  HISTORICAL_PROJECTS_QUERY_KEY,
  type HistoricalProjectsResponse,
} from "@/components/historical-projects";

type Props = { endpoint?: string };

function LoadingRows() {
  return <div className="space-y-2" aria-label="Loading completed projects">
    {[0, 1, 2].map((row) => <div key={row} className="h-20 animate-pulse rounded-2xl bg-black/[0.035]" />)}
  </div>;
}

export function HistoricalProjectsSection({ endpoint = "/api/admin/projects/historical" }: Props) {
  const { lang, dir } = useI18n();
  const L = lang === "ar";
  const [search, setSearch] = useState("");
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery<HistoricalProjectsResponse>({
    queryKey: [...HISTORICAL_PROJECTS_QUERY_KEY, endpoint],
    queryFn: () => fetchHistoricalProjects(endpoint),
    retry: false,
  });
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tab") === "historical") {
      document.getElementById("historical-projects")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);

  const records = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    if (!needle) return data?.records || [];
    return (data?.records || []).filter((record) =>
      [record.projectName, record.sourceCode, record.projectType, record.projectStage]
        .some((value) => value?.toLocaleLowerCase().includes(needle)),
    );
  }, [data?.records, search]);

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
                            {record.subscriptionText && <span>{L ? "الاشتراك:" : "Subscription:"} {record.subscriptionText}</span>}
                            {record.sourceDateText && <span>{L ? "التاريخ:" : "Date:"} {record.sourceDateText}</span>}
                          </div>
                        </div>
                        <div className="shrink-0 rounded-xl bg-[#f4f6f8] px-3 py-2 md:min-w-[132px] md:text-end">
                          <p className="text-[10px] text-slate-500">{L ? "قيمة العقد" : "Contract value"}</p>
                          <p className="mt-0.5 text-sm font-black text-slate-900">{record.contractAmount === null ? (L ? "غير مذكورة" : "Not listed") : record.contractAmount.toLocaleString()}</p>
                          {record.contractAmount !== null && <p className="mt-0.5 text-[9px] leading-4 text-slate-500">{L ? "ليست دخلاً محصلاً · العملة غير مؤكدة" : "Not collected revenue · currency unverified"}</p>}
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
    </section>
  );
}
