import type { RequestHandler } from "express";
import { summarizeLegacyProjectArchive } from "./summary";
import { buildLegacyProjectPatch, parseSubscriptionSnapshot } from "./edit";

export const HISTORICAL_PROJECT_ROUTES = [
  "/api/admin/finance/legacy-project-archive",
  "/api/admin/projects/historical",
];

type HistoricalRecord = {
  _id: unknown;
  contractAmount: number | null;
  approvalStatus?: string;
  approvedAt?: Date | string | null;
  deliveryStatus?: string;
  deliveryConfirmedAt?: Date | string | null;
  subscriptionStatus?: string;
  subscriptionExpiryText?: string;
  [field: string]: unknown;
};

export function historicalProjectsResponse(records: HistoricalRecord[], enabled = true) {
  const visibleRecords = enabled ? records : [];
  const mappedRecords = visibleRecords.map(record => {
    const subscriptionSnapshot = parseSubscriptionSnapshot(record.subscriptionText);
    return {
      id: String(record._id),
      sourceCode: record.sourceCode || "",
      projectName: record.projectName,
      projectType: record.projectType || "",
      relatedLabel: record.relatedLabel || "",
      subscriptionText: record.subscriptionText || "",
      subscriptionStatus: record.subscriptionStatus || subscriptionSnapshot.subscriptionStatus,
      subscriptionExpiryText: record.subscriptionExpiryText ?? subscriptionSnapshot.subscriptionExpiryText,
      daysRemaining: record.daysRemaining ?? null,
      durationDays: record.durationDays ?? null,
      projectStage: record.projectStage || "",
      trackingStatus: ["not_started", "in_progress", "blocked", "completed"].includes(String(record.trackingStatus))
        ? record.trackingStatus
        : record.deliveryStatus === "completed" ? "completed" : "not_started",
      repositoryUrl: record.repositoryUrl || "",
      deploymentUrl: record.deploymentUrl || "",
      technologyStack: record.technologyStack || "",
      technicalNotes: record.technicalNotes || "",
      isDeleted: Boolean(record.deletedAt),
      assignedLabel: record.assignedLabel || "",
      contractAmount: record.contractAmount ?? null,
      sourceDateText: record.sourceDateText || "",
      approvalStatus: record.approvalStatus === "approved" ? "approved" : "pending",
      approvedAt: record.approvedAt ? new Date(record.approvedAt).toISOString() : null,
      deliveryStatus: record.deliveryStatus === "completed" ? "completed" : "unknown",
      deliveryConfirmedAt: record.deliveryConfirmedAt ? new Date(record.deliveryConfirmedAt).toISOString() : null,
      lastEditedAt: record.lastEditedAt ? new Date(record.lastEditedAt).toISOString() : null,
    };
  });
  return {
    enabled,
    ...summarizeLegacyProjectArchive(visibleRecords),
    approvedRecordCount: visibleRecords.filter(record => record.approvalStatus === "approved").length,
    records: mappedRecords,
  };
}

export function createHistoricalProjectEditHandler(dependencies: {
  isEnabled: () => boolean | Promise<boolean>;
  updateRecord: (
    id: string,
    patch: Record<string, string | number | null>,
    editorId: string,
  ) => Promise<HistoricalRecord | null>;
  isValidId?: (id: string) => boolean;
  onError?: (error: unknown) => void;
}): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store, private");
    if (!req.isAuthenticated()) {
      res.status(401).json({ error: "يلزم تسجيل الدخول" });
      return;
    }
    const user = req.user as any;
    if (!["admin", "manager", "owner"].includes(user?.role)) {
      res.status(403).json({ error: "ليس لديك صلاحية تعديل المشاريع" });
      return;
    }
    if (!(await dependencies.isEnabled())) {
      res.status(404).json({ error: "صفحة المشاريع غير متاحة" });
      return;
    }
    const id = String(req.params.id || "");
    if (!(dependencies.isValidId?.(id) ?? /^[a-f\d]{24}$/i.test(id))) {
      res.status(400).json({ error: "معرّف المشروع غير صالح" });
      return;
    }
    const result = buildLegacyProjectPatch(req.body);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    try {
      const editorId = String(user.id || user._id || "");
      const updated = await dependencies.updateRecord(id, result.patch, editorId);
      if (!updated) {
        res.status(404).json({ error: "المشروع غير موجود" });
        return;
      }
      res.json(historicalProjectsResponse([updated]).records[0]);
    } catch (error) {
      dependencies.onError?.(error);
      res.status(500).json({ error: "تعذر حفظ تعديل المشروع" });
    }
  };
}

export function createHistoricalProjectsHandler(dependencies: {
  isEnabled: () => boolean | Promise<boolean>;
  readRecords: (includeDeleted: boolean) => Promise<HistoricalRecord[]>;
  onError?: (error: unknown) => void;
}): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store, private");
    if (!req.isAuthenticated()) {
      res.status(401).json({ error: "يلزم تسجيل الدخول" });
      return;
    }
    const role = (req.user as any)?.role;
    const includeDeleted = req.query.includeDeleted === "1";
    if (!["admin", "manager", "accountant", "owner"].includes(role)
      || (includeDeleted && !["admin", "owner"].includes(role))) {
      res.status(403).json({ error: "ليس لديك صلاحية عرض المشاريع التاريخية" });
      return;
    }
    try {
      const enabled = await dependencies.isEnabled();
      const records = enabled ? await dependencies.readRecords(includeDeleted) : [];
      res.json(historicalProjectsResponse(records, enabled));
    } catch (error) {
      dependencies.onError?.(error);
      res.status(500).json({ error: "تعذر تحميل المشاريع التاريخية؛ أعد المحاولة" });
    }
  };
}

export function createHistoricalProjectArchiveHandler(dependencies: {
  isEnabled: () => boolean | Promise<boolean>;
  setArchived: (id: string, archived: boolean, actorId: string) => Promise<boolean>;
  isValidId?: (id: string) => boolean;
  onError?: (error: unknown) => void;
  archived: boolean;
}): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store, private");
    if (!req.isAuthenticated()) return res.status(401).json({ error: "يلزم تسجيل الدخول" });
    const user = req.user as any;
    if (!["admin", "owner"].includes(user?.role)) return res.status(403).json({ error: "الحذف والاستعادة للمسؤول فقط" });
    if (!(await dependencies.isEnabled())) return res.status(404).json({ error: "صفحة المشاريع غير متاحة" });
    const id = String(req.params.id || "");
    if (!(dependencies.isValidId?.(id) ?? /^[a-f\d]{24}$/i.test(id))) {
      return res.status(400).json({ error: "معرّف المشروع غير صالح" });
    }
    try {
      const changed = await dependencies.setArchived(id, dependencies.archived, String(user.id || user._id || ""));
      if (!changed) return res.status(404).json({ error: "المشروع غير موجود أو حالته تغيّرت" });
      return res.json({ ok: true, archived: dependencies.archived });
    } catch (error) {
      dependencies.onError?.(error);
      return res.status(500).json({ error: dependencies.archived ? "تعذر أرشفة المشروع" : "تعذر استعادة المشروع" });
    }
  };
}

export function createBulkHistoricalTrackingStatusHandler(dependencies: {
  isEnabled: () => boolean | Promise<boolean>;
  updateAll: (status: "in_progress", editorId: string) => Promise<number>;
  onError?: (error: unknown) => void;
}): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store, private");
    if (!req.isAuthenticated()) return res.status(401).json({ error: "يلزم تسجيل الدخول" });
    const user = req.user as any;
    if (!["admin", "owner"].includes(user?.role)) return res.status(403).json({ error: "تغيير حالة المتابعة للمسؤول فقط" });
    if (!(await dependencies.isEnabled())) return res.status(404).json({ error: "صفحة المشاريع غير متاحة" });
    try {
      const updatedCount = await dependencies.updateAll("in_progress", String(user.id || user._id || ""));
      return res.json({ ok: true, updatedCount, trackingStatus: "in_progress" });
    } catch (error) {
      dependencies.onError?.(error);
      return res.status(500).json({ error: "تعذر تحديث حالة المتابعة" });
    }
  };
}
