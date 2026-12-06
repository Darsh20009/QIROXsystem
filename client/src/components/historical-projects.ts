export type HistoricalProjectRecord = {
  id: string;
  sourceCode: string;
  projectName: string;
  projectType: string;
  relatedLabel: string;
  subscriptionText: string;
  subscriptionStatus: "active" | "expired" | "not_started" | "unknown";
  subscriptionExpiryText: string;
  daysRemaining: number | null;
  durationDays: number | null;
  projectStage: string;
  trackingStatus: "not_started" | "in_progress" | "blocked" | "completed";
  repositoryUrl: string;
  deploymentUrl: string;
  technologyStack: string;
  technicalNotes: string;
  isDeleted: boolean;
  assignedLabel: string;
  contractAmount: number | null;
  sourceDateText: string;
  approvalStatus: "approved" | "pending";
  approvedAt: string | null;
  deliveryStatus: "completed" | "unknown";
  deliveryConfirmedAt: string | null;
  lastEditedAt: string | null;
};

export type HistoricalProjectsResponse = {
  enabled: boolean;
  recordCount: number;
  pricedRecordCount: number;
  missingContractAmountCount: number;
  contractValueTotal: number;
  approvedRecordCount: number;
  records: HistoricalProjectRecord[];
};

export const HISTORICAL_PROJECTS_QUERY_KEY = ["/api/admin/projects/historical"] as const;
export const LEGACY_PROJECT_ARCHIVE_QUERY_KEY = ["/api/admin/finance/legacy-project-archive"] as const;

export async function fetchHistoricalProjects(endpoint: string): Promise<HistoricalProjectsResponse> {
  const response = await fetch(endpoint, { credentials: "include" });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.message || body.error || `Request failed (${response.status})`);
  }
  return response.json();
}
