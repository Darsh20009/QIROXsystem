import assert from "node:assert/strict";
import test from "node:test";
import { summarizeLegacyProjectArchive } from "./domains/legacy-project-archive/summary";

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
