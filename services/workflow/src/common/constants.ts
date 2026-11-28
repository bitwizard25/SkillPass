export const USER_ROLES = [
  "TRAINING_CENTRE",
  "DISTRICT_OFFICER",
  "QUALITY_REVIEWER",
  "STATE_OFFICER",
  "CANDIDATE",
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const BATCH_STATUSES = [
  "DRAFT",
  "SUBMITTED",
  "DISTRICT_REVIEW",
  "QUALITY_REVIEW",
  "STATE_REVIEW",
  "APPROVED",
  "REJECTED",
  "RETURNED",
] as const;

export type BatchStatus = (typeof BATCH_STATUSES)[number];

export const APPROVAL_DECISIONS = ["approve", "reject", "return"] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

export const CORRECTION_STATUSES = [
  "PENDING",
  "APPROVED",
  "REJECTED",
] as const;
export type CorrectionStatus = (typeof CORRECTION_STATUSES)[number];
