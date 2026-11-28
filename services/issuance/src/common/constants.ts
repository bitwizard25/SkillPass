export const CERTIFICATE_STATUS = {
  VALID: "VALID",
  CANCELLED: "CANCELLED",
  REPLACED: "REPLACED",
} as const;

export type CertificateStatus =
  (typeof CERTIFICATE_STATUS)[keyof typeof CERTIFICATE_STATUS];

export const JOB_STATUS = {
  PENDING: "PENDING",
  COMPLETED: "COMPLETED",
  FAILED: "FAILED",
} as const;

export type JobStatus = (typeof JOB_STATUS)[keyof typeof JOB_STATUS];

export const CERTIFICATE_EVENT_TYPES = {
  ISSUED: "certificate.issued",
  CANCELLED: "certificate.cancelled",
  REPLACED: "certificate.replaced",
} as const;
