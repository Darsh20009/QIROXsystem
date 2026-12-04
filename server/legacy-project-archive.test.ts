import assert from "node:assert/strict";
import test from "node:test";
import { summarizeLegacyProjectArchive } from "./domains/legacy-project-archive/summary";
import express from "express";
import {
  createHistoricalProjectsHandler,
  historicalProjectsResponse,
  HISTORICAL_PROJECT_ROUTES,
} from "./domains/legacy-project-archive/visibility";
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
