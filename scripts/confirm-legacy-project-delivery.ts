import mongoose from "mongoose";
import { LegacyProjectArchiveModel } from "../server/models/legacy-project-archive";
import { summarizeLegacyProjectArchive } from "../server/domains/legacy-project-archive/summary";

async function main() {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required");
  await mongoose.connect(process.env.MONGODB_URI);
  try {
    const filter = { sourceBatch: "user-project-snapshot-v1" };
    const records = await LegacyProjectArchiveModel.find(filter).lean();
    const summary = summarizeLegacyProjectArchive(records.map(record => ({
      contractAmount: record.contractAmount ?? null,
    })));
    if (summary.recordCount !== 26 || summary.pricedRecordCount !== 13 || summary.contractValueTotal !== 22627) {
      throw new Error("Historical project snapshot did not pass source-total verification");
    }
    const result = await LegacyProjectArchiveModel.updateMany({
      ...filter,
      $or: [
        { deliveryStatus: { $ne: "completed" } },
        { deliveryConfirmedAt: null },
      ],
    }, {
      $set: {
        deliveryStatus: "completed",
        deliveryConfirmedAt: new Date(),
        deliveryConfirmationSource: "user_confirmation",
      },
    });
    console.log(JSON.stringify({
      confirmedNow: result.modifiedCount,
      completedTotal: await LegacyProjectArchiveModel.countDocuments({ ...filter, deliveryStatus: "completed" }),
      sourceRecordCount: summary.recordCount,
      financialRecordsTouched: 0,
    }));
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(() => {
  console.error("Project delivery confirmation failed; verify database availability and source totals.");
  process.exitCode = 1;
});
