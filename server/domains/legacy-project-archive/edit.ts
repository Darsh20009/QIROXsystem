export type LegacySubscriptionStatus = "active" | "expired" | "not_started" | "unknown";

export function parseSubscriptionSnapshot(text: unknown): {
  subscriptionStatus: LegacySubscriptionStatus;
  subscriptionExpiryText: string;
} {
  const value = typeof text === "string" ? text.trim() : "";
  const subscriptionStatus: LegacySubscriptionStatus = value.includes("لم يبدأ")
    ? "not_started"
    : value.includes("منته")
      ? "expired"
      : value.includes("نشط")
        ? "active"
        : "unknown";
  const expiryText = value.match(/ينتهي\s*(.+)$/u)?.[1]?.trim() || "";
  return { subscriptionStatus, subscriptionExpiryText: expiryText };
}

const EDITABLE_TEXT_FIELDS: Record<string, number> = {
  projectName: 160,
  sourceCode: 40,
  projectType: 120,
  relatedLabel: 200,
  assignedLabel: 200,
  sourceDateText: 80,
  subscriptionExpiryText: 80,
  technologyStack: 500,
  technicalNotes: 4000,
};

const EDITABLE_FIELDS = new Set([
  ...Object.keys(EDITABLE_TEXT_FIELDS),
  "repositoryUrl",
  "deploymentUrl",
  "contractAmount",
  "durationDays",
  "subscriptionStatus",
  "trackingStatus",
]);

function isSafeProjectUrl(value: string) {
  if (!value) return true;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && url.hostname.length > 0 && value.length <= 2048;
  } catch {
    return false;
  }
}

export function buildLegacyProjectPatch(input: unknown):
  | { ok: true; patch: Record<string, string | number | null> }
  | { ok: false; error: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "بيانات التعديل غير صالحة" };
  }
  const values = input as Record<string, unknown>;
  const keys = Object.keys(values);
  if (!keys.length || keys.some(key => !EDITABLE_FIELDS.has(key))) {
    return { ok: false, error: "تتضمن التعديلات حقولًا غير مسموح بها" };
  }

  const patch: Record<string, string | number | null> = {};
  for (const [field, maxLength] of Object.entries(EDITABLE_TEXT_FIELDS)) {
    if (!(field in values)) continue;
    if (typeof values[field] !== "string" || values[field].length > maxLength) {
      return { ok: false, error: "أحد النصوص طويل جدًا أو غير صالح" };
    }
    patch[field] = (values[field] as string).trim();
  }
  for (const field of ["repositoryUrl", "deploymentUrl"]) {
    if (!(field in values)) continue;
    if (typeof values[field] !== "string" || !isSafeProjectUrl(values[field] as string)) {
      return { ok: false, error: "رابط المشروع غير صالح" };
    }
    patch[field] = (values[field] as string).trim();
  }
  if ("projectName" in patch && !patch.projectName) {
    return { ok: false, error: "اسم المشروع مطلوب" };
  }
  if ("contractAmount" in values) {
    const amount = values.contractAmount;
    if (amount === null || amount === "") patch.contractAmount = null;
    else if (typeof amount === "number" && Number.isFinite(amount) && amount >= 0 && amount <= 100_000_000) {
      patch.contractAmount = amount;
    } else {
      return { ok: false, error: "قيمة العقد غير صالحة" };
    }
  }
  if ("durationDays" in values) {
    const duration = values.durationDays;
    if (duration === null || duration === "") patch.durationDays = null;
    else if (typeof duration === "number" && Number.isInteger(duration) && duration >= 0 && duration <= 3650) {
      patch.durationDays = duration;
    } else {
      return { ok: false, error: "مدة الاشتراك غير صالحة" };
    }
  }
  if ("subscriptionStatus" in values) {
    if (!["active", "expired", "not_started", "unknown"].includes(String(values.subscriptionStatus))) {
      return { ok: false, error: "حالة الاشتراك غير صالحة" };
    }
    patch.subscriptionStatus = String(values.subscriptionStatus);
  }
  if ("trackingStatus" in values) {
    if (!["not_started", "in_progress", "blocked", "completed"].includes(String(values.trackingStatus))) {
      return { ok: false, error: "حالة المتابعة غير صالحة" };
    }
    patch.trackingStatus = String(values.trackingStatus);
  }
  return { ok: true, patch };
}
