import fs from "node:fs/promises";
import path from "node:path";
import mongoose from "mongoose";
import { LegacyProjectArchiveModel } from "../server/models/legacy-project-archive";
import type { LegacyProjectArchiveRecord } from "../server/models/legacy-project-archive";
import { parseSubscriptionSnapshot } from "../server/domains/legacy-project-archive/edit";

type ImportFile = {
  sourceBatch: string;
  records: Omit<LegacyProjectArchiveRecord, "sourceKey" | "sourceBatch">[];
};

async function main() {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) throw new Error("MONGODB_URI is required to import the supplied archive.");

  const inputPath = path.resolve(process.cwd(), "attached_assets/legacy-project-archive-v1.json");
  const input = JSON.parse(await fs.readFile(inputPath, "utf8")) as ImportFile;
  if (!input.sourceBatch || !Array.isArray(input.records) || input.records.length !== 26) {
    throw new Error("Archive source validation failed; expected the verified 26-record snapshot.");
  }

  const sourceKeys = input.records.map((record) => `${input.sourceBatch}:${record.sourceOrdinal}`);
  if (new Set(sourceKeys).size !== input.records.length) {
    throw new Error("Archive source contains duplicate row identifiers.");
  }
  if (input.records.some((record) => !record.projectName || !Number.isInteger(record.sourceOrdinal))) {
    throw new Error("Archive source contains a row without a name or stable source position.");
  }
  const pricedRecords = input.records.filter((record) => record.contractAmount !== null);
  if (pricedRecords.some((record) => !Number.isFinite(record.contractAmount) || record.contractAmount! < 0)
    || pricedRecords.length !== 13
    || pricedRecords.reduce((sum, record) => sum + record.contractAmount!, 0) !== 22627) {
    throw new Error("Archive contract values do not match the verified source totals.");
  }

  await mongoose.connect(mongoUri);
  try {
    await LegacyProjectArchiveModel.collection.createIndex(
      { sourceKey: 1 },
      { unique: true, name: "legacy_project_archive_source_key_uq" },
    );
    const operations = input.records.map((record) => ({
      updateOne: {
        filter: { sourceKey: `${input.sourceBatch}:${record.sourceOrdinal}` },
        update: {
          $setOnInsert: {
            ...record,
            ...parseSubscriptionSnapshot(record.subscriptionText),
            sourceKey: `${input.sourceBatch}:${record.sourceOrdinal}`,
            sourceBatch: input.sourceBatch,
          },
        },
        upsert: true,
      },
    }));
    const result = await LegacyProjectArchiveModel.bulkWrite(operations, { ordered: false });
    const knownValueTotal = input.records.reduce(
      (total, record) => total + (typeof record.contractAmount === "number" ? record.contractAmount : 0),
      0,
    );
    console.log(JSON.stringify({
      batch: input.sourceBatch,
      sourceRecords: input.records.length,
      inserted: result.upsertedCount,
      alreadyPresent: input.records.length - result.upsertedCount,
      pricedContracts: input.records.filter((record) => typeof record.contractAmount === "number").length,
      knownContractValue: knownValueTotal,
      financialRevenueCreated: 0,
    }));
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error("Legacy project archive import failed:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
});
