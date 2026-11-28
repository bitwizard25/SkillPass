import type { VerifiedCertificate } from "./schema.js";

/** Public verify response — zero PII (no phone/marks). */
export type PublicCertificateDto = {
  certificateNumber: string;
  status: string;
  candidateName: string;
  courseName: string;
  issuedAt: string;
  replacedByNumber: string | null;
};

export function toPublicCertificateDto(
  row: VerifiedCertificate,
): PublicCertificateDto {
  return {
    certificateNumber: row.certificateNumber,
    status: row.status,
    candidateName: row.candidateName,
    courseName: row.courseName,
    issuedAt: row.issuedAt.toISOString(),
    replacedByNumber: row.replacedByNumber,
  };
}
