import { useQuery } from "@tanstack/react-query";
import { AlertCircle, CalendarClock, Database, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { useFlag } from "@/features/customer-journey/hooks/use-feature-flags";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface BriefSource {
  ref: string;
  kind: "order" | "project" | "task" | "checklist";
  label: string;
  status: string;
  updatedAt: string;
  dueAt?: string;
}

interface BriefStatement {
  text: string;
  sourceRefs: string[];
}

interface DailyBrief {
  ok: boolean;
  empty: boolean;
  generatedAt: string;
  sources: BriefSource[];
  summary: BriefStatement | null;
  insights: BriefStatement[];
  nextSteps: BriefStatement[];
}

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return locale === "ar-SA" ? "تاريخ غير متاح" : "Date unavailable";
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function sourceKindLabel(kind: BriefSource["kind"], isArabic: boolean): string {
  const labels: Record<BriefSource["kind"], [string, string]> = {
    order: ["طلب", "Order"],
    project: ["مشروع", "Project"],
    task: ["مهمة", "Task"],
    checklist: ["قائمة مهام", "Checklist"],
  };
  return labels[kind]?.[isArabic ? 0 : 1] || kind;
}

export default function DailyRoleBriefCard() {
  const { lang, dir } = useI18n();
  const isArabic = lang === "ar";
  const enabled = useFlag("FEATURE_DAILY_ROLE_BRIEF");
  const locale = isArabic ? "ar-SA" : "en-US";
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery<DailyBrief>({
    queryKey: ["/api/daily-role-brief", lang],
    enabled,
    staleTime: 10 * 60 * 1000,
    retry: 1,
    queryFn: async () => {
      const response = await fetch(`/api/daily-role-brief?lang=${isArabic ? "ar" : "en"}`, {
        credentials: "include",
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.error || (isArabic ? "تعذّر تحميل الموجز" : "Could not load the brief"));
      }
      return payload;
    },
  });

  if (!enabled) return null;

  const sourceByRef = new Map((data?.sources || []).map(source => [source.ref, source]));
  const renderCitations = (statement: BriefStatement) => (
    <div className="mt-2 flex flex-wrap gap-2">
      {statement.sourceRefs.map(ref => {
        const source = sourceByRef.get(ref);
        if (!source) return null;
        return (
          <span
            key={ref}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-muted/40 px-2 py-1 text-[10px] text-muted-foreground"
            title={`${source.label} · ${formatDate(source.updatedAt, locale)}`}
          >
            <Database className="h-3 w-3 shrink-0" />
            <span className="max-w-[180px] truncate">{sourceKindLabel(source.kind, isArabic)}: {source.label}</span>
            <span className="shrink-0 opacity-75">{formatDate(source.updatedAt, locale)}</span>
          </span>
        );
      })}
    </div>
  );

  return (
    <Card className="overflow-hidden border-violet-200/70 bg-gradient-to-br from-white to-violet-50/60 shadow-sm dark:border-violet-500/20 dark:from-gray-900 dark:to-violet-950/20" dir={dir}>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0 pb-3">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-violet-100 p-2.5 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <CardTitle className="text-base">{isArabic ? "موجزك اليومي الذكي" : "Your daily AI brief"}</CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              {isArabic ? "قراءة واقتراح فقط؛ لا يغيّر البيانات ولا يرسل رسائل." : "Read-only suggestions; it will not change data or send messages."}
            </p>
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-8 shrink-0 gap-1.5"
          onClick={() => refetch()}
          disabled={isFetching}
          aria-label={isArabic ? "تحديث الموجز" : "Refresh brief"}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
          <span className="hidden sm:inline">{isArabic ? "تحديث" : "Refresh"}</span>
        </Button>
      </CardHeader>

      <CardContent className="space-y-4 pt-0">
        {isLoading ? (
          <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground" role="status">
            <Loader2 className="h-4 w-4 animate-spin" />
            {isArabic ? "يجري إعداد موجز من سجلاتك المسموح بها..." : "Preparing a brief from records you can access..."}
          </div>
        ) : isError ? (
          <div className="flex items-start gap-2 rounded-xl border border-destructive/20 bg-destructive/5 p-3 text-sm" role="alert">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div className="flex-1">
              <p>{error instanceof Error ? error.message : (isArabic ? "تعذّر إنشاء الموجز." : "The brief could not be created.")}</p>
              <Button variant="link" className="h-auto p-0 pt-1 text-xs" onClick={() => refetch()}>
                {isArabic ? "حاول مرة أخرى" : "Try again"}
              </Button>
            </div>
          </div>
        ) : data?.empty ? (
          <div className="rounded-xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
            <CalendarClock className="mx-auto mb-2 h-5 w-5 opacity-60" />
            {isArabic ? "لا توجد سجلات مسموح بها لإعداد موجز اليوم. لن نعرض أرقاماً أو معلومات تقديرية." : "There are no accessible records for today's brief. No estimated figures or details are shown."}
          </div>
        ) : data ? (
          <>
            {data.summary && (
              <section className="rounded-xl border border-violet-200/70 bg-white/80 p-3 dark:border-violet-500/15 dark:bg-gray-950/40">
                <p className="text-sm font-medium leading-6">{data.summary.text}</p>
                {renderCitations(data.summary)}
              </section>
            )}

            {data.insights.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-xs font-bold text-muted-foreground">{isArabic ? "ملاحظات من السجلات" : "Record-based insights"}</h3>
                {data.insights.map((item, index) => (
                  <div key={`insight-${index}`} className="rounded-xl border bg-background/70 p-3">
                    <p className="text-sm leading-6">{item.text}</p>
                    {renderCitations(item)}
                  </div>
                ))}
              </section>
            )}

            {data.nextSteps.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-xs font-bold text-muted-foreground">{isArabic ? "خطوات مقترحة للمراجعة" : "Suggested steps to review"}</h3>
                {data.nextSteps.map((item, index) => (
                  <div key={`step-${index}`} className="rounded-xl border bg-background/70 p-3">
                    <p className="text-sm leading-6">{item.text}</p>
                    {renderCitations(item)}
                  </div>
                ))}
              </section>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-[10px] text-muted-foreground">
              <span>{isArabic ? "وقت إعداد الموجز" : "Brief generated"}: {formatDate(data.generatedAt, locale)}</span>
              <Badge variant="outline" className="font-normal">{isArabic ? "مصادر موثّقة" : "Cited sources"}</Badge>
            </div>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
