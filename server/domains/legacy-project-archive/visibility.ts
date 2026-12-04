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
  readRecords: () => Promise<HistoricalRecord[]>;
  onError?: (error: unknown) => void;
}): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store, private");
    if (!req.isAuthenticated()) {
      res.status(401).json({ error: "يلزم تسجيل الدخول" });
      return;
    }
    if (!["admin", "manager", "accountant", "owner"].includes((req.user as any)?.role)) {
      res.status(403).json({ error: "ليس لديك صلاحية عرض المشاريع التاريخية" });
      return;
    }
    try {
      const enabled = await dependencies.isEnabled();
      const records = enabled ? await dependencies.readRecords() : [];
      res.json(historicalProjectsResponse(records, enabled));
    } catch (error) {
      dependencies.onError?.(error);
      res.status(500).json({ error: "تعذر تحميل المشاريع التاريخية؛ أعد المحاولة" });
    }
  };
}
