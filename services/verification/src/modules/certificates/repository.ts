import { eq, inArray, sql } from "drizzle-orm";
import type { VerificationDb } from "../../common/db.js";
import {
  verifiedCertificates,
  type NewVerifiedCertificate,
  type VerifiedCertificate,
} from "./schema.js";

type Tx = Parameters<Parameters<VerificationDb["transaction"]>[0]>[0];
type DbOrTx = VerificationDb | Tx;

export class CertificatesRepository {
  constructor(private readonly db: VerificationDb) {}

  async findByNumber(
    certificateNumber: string,
    db: DbOrTx = this.db,
  ): Promise<VerifiedCertificate | null> {
    const rows = await db
      .select()
      .from(verifiedCertificates)
      .where(eq(verifiedCertificates.certificateNumber, certificateNumber))
      .limit(1);
    return rows[0] ?? null;
  }

  async findByNumbers(
    certificateNumbers: string[],
    db: DbOrTx = this.db,
  ): Promise<VerifiedCertificate[]> {
    if (certificateNumbers.length === 0) return [];
    return db
      .select()
      .from(verifiedCertificates)
      .where(inArray(verifiedCertificates.certificateNumber, certificateNumbers));
  }

  /**
   * Version-gated upsert: writes only when incoming aggregateVersion is strictly
   * greater than the existing row (or the row does not exist).
   * Returns true when a write was applied.
   */
  async upsertIfNewer(
    row: NewVerifiedCertificate,
    db: DbOrTx = this.db,
  ): Promise<boolean> {
    const now = new Date();
    const values: NewVerifiedCertificate = {
      certificateNumber: row.certificateNumber,
      candidateName: row.candidateName,
      courseName: row.courseName,
      status: row.status,
      replacedByNumber: row.replacedByNumber ?? null,
      aggregateVersion: row.aggregateVersion,
      issuedAt: row.issuedAt,
      updatedAt: row.updatedAt ?? now,
    };

    const inserted = await db
      .insert(verifiedCertificates)
      .values(values)
      .onConflictDoUpdate({
        target: verifiedCertificates.certificateNumber,
        set: {
          candidateName: values.candidateName,
          courseName: values.courseName,
          status: values.status,
          replacedByNumber: values.replacedByNumber,
          aggregateVersion: values.aggregateVersion,
          issuedAt: values.issuedAt,
          updatedAt: now,
        },
        setWhere: sql`${verifiedCertificates.aggregateVersion} < ${values.aggregateVersion}`,
      })
      .returning({
        certificateNumber: verifiedCertificates.certificateNumber,
      });

    return inserted.length > 0;
  }

  async truncate(db: DbOrTx = this.db): Promise<void> {
    await db.execute(sql`TRUNCATE TABLE verified_certificates`);
  }

  async listAll(db: DbOrTx = this.db): Promise<VerifiedCertificate[]> {
    return db.select().from(verifiedCertificates);
  }
}
