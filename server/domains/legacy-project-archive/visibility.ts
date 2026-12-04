import type { RequestHandler } from "express";
import { summarizeLegacyProjectArchive } from "./summary";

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
  [field: string]: unknown;
};

export function historicalProjectsResponse(records: HistoricalRecord[], enabled = true) {
  const visibleRecords = enabled ? records : [];
  return {
    enabled,
    ...summarizeLegacyProjectArchive(visibleRecords),
    approvedRecordCount: visibleRecords.filter(record => record.approvalStatus === "approved").length,
    records: visibleRecords.map(record => ({
      id: String(record._id),
      sourceCode: record.sourceCode || "",
      projectName: record.projectName,
      projectType: record.projectType || "",
      relatedLabel: record.relatedLabel || "",
      subscriptionText: record.subscriptionText || "",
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
    })),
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
