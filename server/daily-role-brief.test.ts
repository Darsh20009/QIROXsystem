import test from "node:test";
import assert from "node:assert/strict";
import {
  buildOrderScopeFilter,
  buildProjectScopeFilter,
  parseDailyBriefReply,
  type DailyBriefSource,
} from "./daily-role-brief";

test("clients are scoped to their own orders and projects", () => {
  assert.deepEqual(buildOrderScopeFilter("client", "client-1"), { userId: "client-1" });
  assert.deepEqual(buildProjectScopeFilter("client", "client-1"), { clientId: "client-1" });
});

test("staff order scope only includes assigned orders", () => {
  assert.deepEqual(buildOrderScopeFilter("developer", "staff-1"), {
    $or: [{ assignedTo: "staff-1" }, { assignedToIds: "staff-1" }],
  });
});

test("portfolio roles can read portfolio records without widening other roles", () => {
  assert.deepEqual(buildOrderScopeFilter("manager", "manager-1"), {});
  assert.deepEqual(buildProjectScopeFilter("manager", "manager-1"), {});
  assert.deepEqual(buildProjectScopeFilter("developer", "staff-1", ["project-1"]), {
    $or: [{ managerId: "staff-1" }, { _id: { $in: ["project-1"] } }],
  });
});

test("daily brief rejects unsupported or uncited statements", () => {
  const sources: DailyBriefSource[] = [{
    ref: "S1",
    kind: "task",
    label: "مراجعة",
    status: "pending",
    updatedAt: "2026-12-01T00:00:00.000Z",
  }];
  const parsed = parseDailyBriefReply(JSON.stringify({
    summary: { text: "يوجد عمل للمراجعة", sourceRefs: ["S1", "S99"] },
    insights: [
      { text: "ادعاء بلا مصدر", sourceRefs: [] },
      { text: "راجع المهمة", sourceRefs: ["S1"] },
    ],
    nextSteps: [{ text: "خطوة بلا مصدر", sourceRefs: ["unknown"] }],
  }), sources);

  assert.deepEqual(parsed, {
    summary: { text: "يوجد عمل للمراجعة", sourceRefs: ["S1"] },
    insights: [{ text: "راجع المهمة", sourceRefs: ["S1"] }],
    nextSteps: [],
  });
});

test("daily brief rejects malformed AI output", () => {
  assert.equal(parseDailyBriefReply("لا توجد بيانات كافية", []), null);
});

test("daily brief drops unsupported numbers and financial claims", () => {
  const sources: DailyBriefSource[] = [{
    ref: "S1",
    kind: "project",
    label: "مشروع",
    status: "in_progress",
    updatedAt: "2026-12-01T00:00:00.000Z",
  }];
  const parsed = parseDailyBriefReply(JSON.stringify({
    summary: { text: "لديك 3 مشاريع نشطة", sourceRefs: ["S1"] },
    insights: [{ text: "الربح ارتفع", sourceRefs: ["S1"] }],
    nextSteps: [{ text: "راجع حالة المشروع", sourceRefs: ["S1"] }],
  }), sources);

  assert.deepEqual(parsed, {
    summary: null,
    insights: [],
    nextSteps: [{ text: "راجع حالة المشروع", sourceRefs: ["S1"] }],
  });
});
