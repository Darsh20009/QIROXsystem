import type { Express, Request, Response, NextFunction } from "express";
import { OrderModel } from "./models/orders";
import {
  ChecklistItemModel,
  ProjectMemberModel,
  ProjectModel,
  TaskModel,
} from "./models/projects";
import { qiroxChat } from "./qirox-ai-engine";

const ALL_ORDER_ROLES = new Set([
  "admin", "manager", "owner", "accountant", "sales_manager", "data_entry",
]);
const PORTFOLIO_ROLES = new Set(["admin", "manager"]);
const ACTIVE_STATUSES = ["completed", "cancelled", "rejected", "closed"];
const MAX_SOURCE_COUNT = 20;

export interface DailyBriefSource {
  ref: string;
  kind: "order" | "project" | "task" | "checklist";
  label: string;
  status: string;
  updatedAt: string;
  dueAt?: string;
  priority?: string;
}

export interface DailyBriefStatement {
  text: string;
  sourceRefs: string[];
}

export interface ParsedDailyBrief {
  summary: DailyBriefStatement | null;
  insights: DailyBriefStatement[];
  nextSteps: DailyBriefStatement[];
}

function idOf(value: any): string {
  return String(value?._id ?? value?.id ?? value ?? "");
}

function validIsoDate(value: unknown): string | null {
  if (!value) return null;
  const date = new Date(value as any);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function shortId(value: any): string {
  return idOf(value).slice(-6);
}

export function buildOrderScopeFilter(role: string, userId: string): Record<string, any> {
  if (ALL_ORDER_ROLES.has(role)) return {};
  if (role === "client") return { userId };
  return { $or: [{ assignedTo: userId }, { assignedToIds: userId }] };
}

export function buildProjectScopeFilter(
  role: string,
  userId: string,
  memberProjectIds: string[] = [],
): Record<string, any> {
  if (role === "client") return { clientId: userId };
  if (PORTFOLIO_ROLES.has(role)) return {};
  return { $or: [{ managerId: userId }, { _id: { $in: memberProjectIds } }] };
}

function mapOrderSource(order: any): Omit<DailyBriefSource, "ref"> | null {
  const updatedAt = validIsoDate(order.updatedAt || order.createdAt);
  if (!updatedAt) return null;
  return {
    kind: "order",
    label: String(order.projectType || order.serviceType || "طلب مشروع").slice(0, 120),
    status: String(order.status || "غير محدد").slice(0, 40),
    updatedAt,
  };
}

function mapProjectSource(project: any): Omit<DailyBriefSource, "ref"> | null {
  const updatedAt = validIsoDate(project.updatedAt || project.createdAt);
  if (!updatedAt) return null;
  const label = project.branding?.publicNameAr
    || project.branding?.publicName
    || `مشروع #${shortId(project)}`;
  return {
    kind: "project",
    label: String(label).slice(0, 120),
    status: String(project.status || "غير محدد").slice(0, 40),
    updatedAt,
    ...(validIsoDate(project.deadline) ? { dueAt: validIsoDate(project.deadline)! } : {}),
  };
}

function mapTaskSource(task: any): Omit<DailyBriefSource, "ref"> | null {
  const updatedAt = validIsoDate(task.updatedAt || task.createdAt);
  if (!updatedAt) return null;
  return {
    kind: "task",
    label: String(task.title || "مهمة").slice(0, 120),
    status: String(task.status || "pending").slice(0, 40),
    updatedAt,
    ...(validIsoDate(task.dueDate) ? { dueAt: validIsoDate(task.dueDate)! } : {}),
    ...(task.priority ? { priority: String(task.priority).slice(0, 24) } : {}),
  };
}

function mapChecklistSource(item: any): Omit<DailyBriefSource, "ref"> | null {
  const updatedAt = validIsoDate(item.updatedAt || item.createdAt);
  if (!updatedAt) return null;
  return {
    kind: "checklist",
    label: String(item.title || "مهمة شخصية").slice(0, 120),
    status: item.done ? "completed" : "pending",
    updatedAt,
    ...(validIsoDate(item.dueDate) ? { dueAt: validIsoDate(item.dueDate)! } : {}),
    ...(item.priority ? { priority: String(item.priority).slice(0, 24) } : {}),
  };
}

function assignSourceRefs(
  records: Array<Omit<DailyBriefSource, "ref"> | null>,
): DailyBriefSource[] {
  const grouped = {
    task: [] as Omit<DailyBriefSource, "ref">[],
    checklist: [] as Omit<DailyBriefSource, "ref">[],
    project: [] as Omit<DailyBriefSource, "ref">[],
    order: [] as Omit<DailyBriefSource, "ref">[],
  };
  records
    .filter((source): source is Omit<DailyBriefSource, "ref"> => Boolean(source))
    .forEach(source => grouped[source.kind].push(source));

  const selected: Omit<DailyBriefSource, "ref">[] = [];
  const kindOrder: DailyBriefSource["kind"][] = ["task", "checklist", "project", "order"];
  for (let index = 0; selected.length < MAX_SOURCE_COUNT; index++) {
    let addedAtThisLevel = false;
    for (const kind of kindOrder) {
      const source = grouped[kind][index];
      if (!source) continue;
      selected.push(source);
      addedAtThisLevel = true;
      if (selected.length >= MAX_SOURCE_COUNT) break;
    }
    if (!addedAtThisLevel) break;
  }
  return selected.map((source, index) => ({ ...source, ref: `S${index + 1}` }));
}

function parseObjectReply(reply: string): any | null {
  const text = String(reply || "").trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1] || text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  if (!candidate || !candidate.startsWith("{") || !candidate.endsWith("}")) return null;
  try {
    return JSON.parse(candidate);
  } catch {
    return null;
  }
}

function cleanStatement(value: any, allowedRefs: Set<string>): DailyBriefStatement | null {
  if (!value || typeof value.text !== "string") return null;
  const text = value.text.trim().replace(/\s+/g, " ").slice(0, 500);
  if (!text) return null;
  // The brief deliberately excludes numerical and financial claims in v1:
  // a cited operational record is not enough evidence for a computed metric.
  if (/[0-9\u0660-\u0669]|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|sar|usd|revenue|profit|income|cost|expense|salary|budget|financial)\b|ريال|دولار|ربح|أرباح|إيراد|دخل|تكلفة|مصروف|مالية|راتب|ميزانية/i.test(text)) {
    return null;
  }
  const sourceRefs = Array.isArray(value.sourceRefs)
    ? [...new Set(value.sourceRefs.filter((ref: unknown): ref is string =>
        typeof ref === "string" && allowedRefs.has(ref),
      ))].slice(0, 5)
    : [];
  if (sourceRefs.length === 0) return null;
  return { text, sourceRefs };
}

export function parseDailyBriefReply(reply: string, sources: DailyBriefSource[]): ParsedDailyBrief | null {
  const parsed = parseObjectReply(reply);
  if (!parsed || typeof parsed !== "object") return null;
  const allowedRefs = new Set(sources.map(source => source.ref));
  const summary = cleanStatement(parsed.summary, allowedRefs);
  const insights = (Array.isArray(parsed.insights) ? parsed.insights : [])
    .map((item: any) => cleanStatement(item, allowedRefs))
    .filter((item: DailyBriefStatement | null): item is DailyBriefStatement => Boolean(item))
    .slice(0, 5);
  const nextSteps = (Array.isArray(parsed.nextSteps) ? parsed.nextSteps : [])
    .map((item: any) => cleanStatement(item, allowedRefs))
    .filter((item: DailyBriefStatement | null): item is DailyBriefStatement => Boolean(item))
    .slice(0, 5);
  if (!summary && insights.length === 0 && nextSteps.length === 0) return null;
  return { summary, insights, nextSteps };
}

async function isDailyBriefEnabled(): Promise<boolean> {
  try {
    const { container, TOKENS, FeatureFlag } = await import("./infrastructure");
    const flags = container.tryResolve<{ isEnabled(flag: string): boolean }>(TOKENS.FeatureFlags);
    if (flags?.isEnabled) return flags.isEnabled(FeatureFlag.DAILY_ROLE_BRIEF);
  } catch {
    // Use the environment fallback until infrastructure has initialized.
  }
  const raw = (process.env.FEATURE_DAILY_ROLE_BRIEF ?? "").toLowerCase().trim();
  return ["true", "1", "yes", "on"].includes(raw);
}

function requireDailyBriefFlag(handler: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response, _next: NextFunction) => {
    if (!(await isDailyBriefEnabled())) {
      return res.status(404).json({ error: "Not found" });
    }
    try {
      await handler(req, res);
    } catch (error: any) {
      console.error("[DailyRoleBrief] request failed:", error?.message || error);
      res.status(500).json({ error: "تعذّر تحميل الموجز اليومي" });
    }
  };
}

async function collectSources(user: any): Promise<DailyBriefSource[]> {
  const role = String(user?.role || "");
  const userId = idOf(user);
  const now = new Date();
  const dueSoon = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const activeTaskFilter = {
    status: { $nin: ACTIVE_STATUSES },
    $or: [{ dueDate: { $lte: dueSoon } }, { dueDate: null }, { dueDate: { $exists: false } }],
  };

  let memberProjectIds: string[] = [];
  if (role !== "client" && !PORTFOLIO_ROLES.has(role)) {
    const memberships = await ProjectMemberModel.find({ userId }).select("projectId").lean();
    memberProjectIds = memberships.map((membership: any) => idOf(membership.projectId)).filter(Boolean);
  }

  const orderFilter = {
    ...buildOrderScopeFilter(role, userId),
    status: { $nin: ACTIVE_STATUSES },
  };
  const projectFilter = {
    ...buildProjectScopeFilter(role, userId, memberProjectIds),
    status: { $ne: "closed" },
  };

  const queryTasks = role === "client"
    ? Promise.resolve([])
    : TaskModel.find({
        ...activeTaskFilter,
        ...(PORTFOLIO_ROLES.has(role) ? {} : { assignedTo: userId }),
      })
      .select("title status priority dueDate updatedAt createdAt")
      .sort({ dueDate: 1, updatedAt: -1 })
      .limit(10)
      .lean();

  const queryChecklist = role === "client"
    ? Promise.resolve([])
    : ChecklistItemModel.find({
        done: { $ne: true },
        $or: [{ userId }, { assignedTo: userId }, { sharedWith: userId }],
      })
      .select("title status priority dueDate updatedAt createdAt done")
      .sort({ dueDate: 1, updatedAt: -1 })
      .limit(8)
      .lean();

  const [orders, projects, tasks, checklist] = await Promise.all([
    OrderModel.find(orderFilter)
      .select("projectType serviceType status updatedAt createdAt")
      .sort({ updatedAt: -1, createdAt: -1 })
      .limit(8)
      .lean(),
    ProjectModel.find(projectFilter)
      .select("status progress deadline updatedAt createdAt branding.publicName branding.publicNameAr")
      .sort({ deadline: 1, updatedAt: -1 })
      .limit(8)
      .lean(),
    queryTasks,
    queryChecklist,
  ]);

  return assignSourceRefs([
    ...projects.map(mapProjectSource),
    ...orders.map(mapOrderSource),
    ...tasks.map(mapTaskSource),
    ...checklist.map(mapChecklistSource),
  ]);
}

export function registerDailyRoleBriefRoutes(app: Express): void {
  app.get("/api/daily-role-brief", (req, res, next) => {
    if (!req.isAuthenticated()) return res.sendStatus(401);
    return requireDailyBriefFlag(async (req, res) => {
      res.setHeader("Cache-Control", "private, no-store");
      const user = req.user as any;
      const language = req.query.lang === "en" ? "en" : "ar";
      const generatedAt = new Date().toISOString();
      const sources = await collectSources(user);

      if (sources.length === 0) {
        return res.json({
          ok: true,
          empty: true,
          role: String(user.role || ""),
          generatedAt,
          sources: [],
          summary: null,
          insights: [],
          nextSteps: [],
        });
      }

      const sourceContext = [
        "You are generating a read-only daily brief from only the records below.",
        "Never invent facts, counts, dates, money, or actions. Do not infer missing values.",
        "Do not mention financial information. Every summary, insight, and next step must cite one or more exact sourceRefs from the data.",
        "Return valid JSON only: {\"summary\":{\"text\":\"...\",\"sourceRefs\":[\"S1\"]},\"insights\":[{\"text\":\"...\",\"sourceRefs\":[\"S1\"]}],\"nextSteps\":[{\"text\":\"...\",\"sourceRefs\":[\"S1\"]}]}",
        `Role: ${String(user.role || "employee")}`,
        `Language: ${language === "ar" ? "Arabic" : "English"}`,
        `Data as of: ${generatedAt}`,
        `Allowed records: ${JSON.stringify(sources.map(({ ref, kind, status, updatedAt, dueAt, priority }) => ({
          ref, kind, status, updatedAt, ...(dueAt ? { dueAt } : {}), ...(priority ? { priority } : {}),
        })))}`,
      ].join("\n");

      const result = await qiroxChat(
        [
          {
            role: "system",
            content: "Follow the data-grounding, privacy, citation, and JSON rules in the scoped context exactly. If a recommendation cannot be supported by a cited record, omit it.",
          },
          {
            role: "user",
            content: language === "ar"
              ? "أنشئ موجزاً يومياً قصيراً للبيانات المحددة فقط. اجعل الخطوات المقترحة للقراءة والمراجعة فقط، ولا تنفذ أي إجراء."
              : "Create a concise daily brief using only the scoped records. Suggestions are read-only; do not execute actions.",
          },
        ],
        {
          source: "daily-role-brief",
          useRag: false,
          liveContext: sourceContext,
        },
      );
      const brief = parseDailyBriefReply(result.reply, sources);
      if (!brief) {
        return res.status(503).json({
          error: "تعذّر إنشاء موجز موثّق حالياً. أعد المحاولة لاحقاً.",
          code: "DAILY_BRIEF_UNGROUNDED",
        });
      }

      res.json({
        ok: true,
        empty: false,
        role: String(user.role || ""),
        generatedAt,
        sources,
        ...brief,
      });
    })(req, res, next);
  });
}
