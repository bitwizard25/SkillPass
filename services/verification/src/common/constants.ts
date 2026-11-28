export const CERTIFICATE_STATUS = {
  ISSUED: "ISSUED",
  CANCELLED: "CANCELLED",
  REPLACED: "REPLACED",
} as const;

export type CertificateStatus =
  (typeof CERTIFICATE_STATUS)[keyof typeof CERTIFICATE_STATUS];
