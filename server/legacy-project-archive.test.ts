import assert from "node:assert/strict";
import test from "node:test";
import { summarizeLegacyProjectArchive } from "./domains/legacy-project-archive/summary";
import express from "express";
import {
  createHistoricalProjectEditHandler,
  createHistoricalProjectsHandler,
  historicalProjectsResponse,
  HISTORICAL_PROJECT_ROUTES,
} from "./domains/legacy-project-archive/visibility";
import { buildLegacyProjectPatch, parseSubscriptionSnapshot } from "./domains/legacy-project-archive/edit";
import { FeatureFlag, FeatureFlagEngine } from "./infrastructure/feature-flags";

test("archive totals contract values separately and skips missing source amounts", () => {
  const summary = summarizeLegacyProjectArchive([
    { contractAmount: 500 },
    { contractAmount: null },
    { contractAmount: 250.5 },
  ]);

  assert.deepEqual(summary, {
    recordCount: 3,
    pricedRecordCount: 2,
    missingContractAmountCount: 1,
    contractValueTotal: 750.5,
  });
  assert.equal("revenue" in summary, false);
});

test("empty archive has no contract total", () => {
  assert.deepEqual(summarizeLegacyProjectArchive([]), {
    recordCount: 0,
    pricedRecordCount: 0,
    missingContractAmountCount: 0,
    contractValueTotal: 0,
  });
});

test("approved project register is enabled by default on fresh deployments", () => {
  assert.equal(new FeatureFlagEngine({}).isEnabled(FeatureFlag.LEGACY_PROJECT_ARCHIVE_V1), true);
});

test("historical visibility preserves missing values and separates approval from payment", () => {
  const response = historicalProjectsResponse([{
    _id: "test-record",
    contractAmount: null,
    approvalStatus: "approved",
    approvedAt: new Date("2026-12-04T00:00:00Z"),
    deliveryStatus: "completed",
    deliveryConfirmedAt: new Date("2026-12-04T00:00:00Z"),
    internalSecret: "must-not-be-exposed",
  }]);
  assert.equal(response.approvedRecordCount, 1);
  assert.equal(response.records[0].contractAmount, null);
  assert.equal(response.records[0].approvalStatus, "approved");
  assert.equal(response.records[0].deliveryStatus, "completed");
  assert.equal(response.records[0].subscriptionStatus, "unknown");
  assert.equal(response.records[0].deliveryConfirmedAt, "2026-12-04T00:00:00.000Z");
  assert.equal("paymentStatus" in response.records[0], false);
  assert.equal("internalSecret" in response.records[0], false);
  const unconfirmedDelivery = historicalProjectsResponse([{
    _id: "unconfirmed",
    contractAmount: 700,
  }]);
  assert.equal(unconfirmedDelivery.records[0].deliveryStatus, "unknown");
  assert.equal("revenue" in response, false);
  assert.equal(response.contractValueTotal, 0);
});

test("subscription source text is normalized without inventing a year", () => {
  assert.deepEqual(parseSubscriptionSnapshot("منتهٍ · ينتهي ٢٨ سبتمبر"), {
    subscriptionStatus: "expired",
    subscriptionExpiryText: "٢٨ سبتمبر",
  });
  assert.deepEqual(parseSubscriptionSnapshot("لم يبدأ الاشتراك"), {
    subscriptionStatus: "not_started",
    subscriptionExpiryText: "",
  });
  assert.deepEqual(parseSubscriptionSnapshot("نشط · ينتهي ٢ أبريل"), {
    subscriptionStatus: "active",
    subscriptionExpiryText: "٢ أبريل",
  });
});

test("project edits accept only bounded editable fields", () => {
  assert.deepEqual(buildLegacyProjectPatch({
    projectName: "مفاصل",
    contractAmount: 500,
    subscriptionStatus: "expired",
    subscriptionExpiryText: "٢٨ سبتمبر",
  }), {
    ok: true,
    patch: {
      projectName: "مفاصل",
      contractAmount: 500,
      subscriptionStatus: "expired",
      subscriptionExpiryText: "٢٨ سبتمبر",
    },
  });
  assert.equal(buildLegacyProjectPatch({ contractAmount: -1 }).ok, false);
  assert.equal(buildLegacyProjectPatch({ paymentStatus: "approved" }).ok, false);
  assert.equal(buildLegacyProjectPatch({ projectName: "x".repeat(161) }).ok, false);
});

test("both historical project routes enforce access, flags, and honest failure states", async () => {
  let enabled = true;
  let fail = false;
  let reads = 0;
  const app = express();
  app.use((req, _res, next) => {
    const role = req.headers["x-test-role"];
    req.isAuthenticated = (() => Boolean(role)) as any;
    if (role) req.user = { role } as any;
    next();
  });
  app.get(HISTORICAL_PROJECT_ROUTES, createHistoricalProjectsHandler({
    isEnabled: () => enabled,
    readRecords: async () => {
      reads++;
      if (fail) throw new Error("test failure");
      return [{ _id: "test-record", contractAmount: 500, approvalStatus: "approved" }];
    },
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  const request = (path: string, role?: string) => fetch(`http://127.0.0.1:${port}${path}`, {
    headers: role ? { "x-test-role": role } : {},
  });
  try {
    for (const path of HISTORICAL_PROJECT_ROUTES) {
      assert.equal((await request(path)).status, 401);
      for (const role of ["client", "data_entry", "developer", "sales_manager"]) {
        assert.equal((await request(path, role)).status, 403);
      }
      assert.equal(reads, path === HISTORICAL_PROJECT_ROUTES[0] ? 0 : 4);
      for (const role of ["admin", "manager", "accountant", "owner"]) {
        const response = await request(path, role);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("cache-control"), "no-store, private");
        const result = await response.json() as any;
        assert.equal(result.recordCount, 1);
        assert.equal(result.approvedRecordCount, 1);
        assert.equal(result.contractValueTotal, 500);
      }
    }
    enabled = false;
    const before = reads;
    const disabled = await (await request(HISTORICAL_PROJECT_ROUTES[1], "admin")).json() as any;
    assert.equal(disabled.enabled, false);
    assert.deepEqual(disabled.records, []);
    assert.equal(reads, before);
    enabled = true;
    fail = true;
    assert.equal((await request(HISTORICAL_PROJECT_ROUTES[1], "admin")).status, 500);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test("project edit route restricts roles and never accepts payment edits", async () => {
  let enabled = true;
  let saved: Record<string, unknown> | null = null;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const role = req.headers["x-test-role"];
    req.isAuthenticated = (() => Boolean(role)) as any;
    if (role) req.user = { id: "editor-id", role } as any;
    next();
  });
  app.patch("/api/admin/projects/historical/:id", createHistoricalProjectEditHandler({
    isEnabled: () => enabled,
    updateRecord: async (_id, patch, editorId) => {
      saved = { ...patch, editorId };
      return { _id: "a".repeat(24), contractAmount: 500, ...patch } as any;
    },
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  const request = (role: string | undefined, body: Record<string, unknown>, id = "a".repeat(24)) => fetch(
    `http://127.0.0.1:${port}/api/admin/projects/historical/${id}`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...(role ? { "x-test-role": role } : {}),
      },
      body: JSON.stringify(body),
    },
  );
  try {
    assert.equal((await request(undefined, { projectName: "مفاصل" })).status, 401);
    assert.equal((await request("accountant", { projectName: "مفاصل" })).status, 403);
    assert.equal((await request("admin", { projectName: "مفاصل" }, "invalid")).status, 400);
    assert.equal((await request("admin", { paymentStatus: "approved" })).status, 400);
    const response = await request("manager", { projectName: "مفاصل", subscriptionStatus: "expired" });
    assert.equal(response.status, 200);
    const result = await response.json() as any;
    assert.equal(result.projectName, "مفاصل");
    assert.equal(result.subscriptionStatus, "expired");
    assert.deepEqual(saved, { projectName: "مفاصل", subscriptionStatus: "expired", editorId: "editor-id" });
    enabled = false;
    assert.equal((await request("admin", { projectName: "مفاصل" })).status, 404);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
