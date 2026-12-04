import mongoose from "mongoose";
import { LegacyProjectArchiveModel } from "../server/models/legacy-project-archive";
import { summarizeLegacyProjectArchive } from "../server/domains/legacy-project-archive/summary";

async function main() {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required");
  await mongoose.connect(process.env.MONGODB_URI);
  try {
    const batch = { sourceBatch: "user-project-snapshot-v1" };
    const records = await LegacyProjectArchiveModel.find(batch).lean();
    const summary = summarizeLegacyProjectArchive(records.map(record => ({
      contractAmount: record.contractAmount ?? null,
    })));
    if (summary.recordCount !== 26 || summary.pricedRecordCount !== 13 || summary.contractValueTotal !== 22627) {
      throw new Error("Historical records differ from the verified source; no approval was written");
    }
    const result = await LegacyProjectArchiveModel.updateMany({
      ...batch, approvalStatus: { $ne: "approved" },
    }, {
      $set: { approvalStatus: "approved", approvedAt: new Date(), approvalSource: "user_confirmation" },
    });
    console.log(JSON.stringify({
      approvedNow: result.modifiedCount,
      approvedTotal: await LegacyProjectArchiveModel.countDocuments({ ...batch, approvalStatus: "approved" }),
      ...summary,
      financialRecordsTouched: 0,
    }));
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(() => {
  console.error("Historical project approval failed; verify database availability and source totals.");
  process.exitCode = 1;
});
