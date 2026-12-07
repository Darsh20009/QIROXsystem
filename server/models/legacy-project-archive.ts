import mongoose from "mongoose";

const legacyProjectArchiveSchema = new mongoose.Schema({
  sourceKey: { type: String, required: true },
  sourceBatch: { type: String, required: true, index: true },
  sourceOrdinal: { type: Number, required: true },
  sourceCode: { type: String, default: "" },
  projectName: { type: String, required: true },
  projectType: { type: String, default: "" },
  relatedLabel: { type: String, default: "" },
  subscriptionText: { type: String, default: "" },
  subscriptionStatus: { type: String, enum: ["active", "expired", "not_started", "unknown"], default: "unknown" },
  subscriptionExpiryText: { type: String, default: "" },
  daysRemaining: { type: Number, default: null },
  durationDays: { type: Number, default: null },
  projectStage: { type: String, default: "" },
  trackingStatus: { type: String, enum: ["not_started", "in_progress", "blocked", "completed"], default: null },
  trackingStatusUpdatedAt: { type: Date, default: null },
  trackingStatusUpdatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  assignedLabel: { type: String, default: "" },
  repositoryUrl: { type: String, default: "" },
  deploymentUrl: { type: String, default: "" },
  technologyStack: { type: String, default: "" },
  technicalNotes: { type: String, default: "" },
  contractAmount: { type: Number, default: null, min: 0 },
  sourceDateText: { type: String, default: "" },
  approvalStatus: { type: String, enum: ["pending", "approved"], default: "pending" },
  approvedAt: { type: Date, default: null },
  approvalSource: { type: String, enum: ["user_confirmation"], default: undefined },
  deliveryStatus: { type: String, enum: ["completed", "unknown"], default: "unknown" },
  deliveryConfirmedAt: { type: Date, default: null },
  deletedAt: { type: Date, default: null, index: true },
  deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  deliveryConfirmationSource: { type: String, enum: ["user_confirmation"], default: undefined },
  lastEditedAt: { type: Date, default: null },
  lastEditedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
}, {
  timestamps: true,
  collection: "legacy_project_archive",
});

legacyProjectArchiveSchema.index(
  { sourceKey: 1 },
  { unique: true, name: "legacy_project_archive_source_key_uq" },
);

export const LegacyProjectArchiveModel: mongoose.Model<mongoose.InferSchemaType<typeof legacyProjectArchiveSchema>> = mongoose.models.LegacyProjectArchive
  || mongoose.model("LegacyProjectArchive", legacyProjectArchiveSchema);

export type LegacyProjectArchiveRecord = {
  sourceKey: string;
  sourceBatch: string;
  sourceOrdinal: number;
  sourceCode: string;
  projectName: string;
  projectType: string;
  relatedLabel: string;
  subscriptionText: string;
  daysRemaining: number | null;
  durationDays: number | null;
  projectStage: string;
  assignedLabel: string;
  contractAmount: number | null;
  sourceDateText: string;
};
