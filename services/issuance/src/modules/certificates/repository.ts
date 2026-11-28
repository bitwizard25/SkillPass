import { and, asc, eq, gt } from "drizzle-orm";
import { ConflictError, NotFoundError } from "@skillpass/contracts";
import type { IssuanceDb, IssuanceTx } from "../../common/db.js";
import { CERTIFICATE_STATUS } from "../../common/constants.js";
import {
  certificateEvents,
  certificates,
  correctionIntents,
  type CertificateEventRow,
  type CertificateRow,
} from "./schema.js";

type DbLike = IssuanceDb | IssuanceTx;

export type InsertCertificateInput = {
  id: string;
  certificateNumber: string;
  batchId: string;
  candidateId: string;
  courseId: string;
  candidateName: string;
  candidatePhone: string;
  courseName: string;
  status: typeof CERTIFICATE_STATUS.VALID;
  aggregateVersion: number;
  pdfPath: string;
  issuedAt: Date;
};

export type AppendCertificateEventInput = {
  eventId: string;
  certificateNumber: string;
  eventType: string;
  aggregateVersion: number;
  payloadJsonb: Record<string, unknown>;
  occurredAt: Date;
};

export class CertificatesRepository {
  constructor(private readonly db: IssuanceDb) {}

  private executor(tx?: IssuanceTx): DbLike {
    return tx ?? this.db;
  }

  async insertCertificate(
    input: InsertCertificateInput,
    tx?: IssuanceTx,
  ): Promise<CertificateRow> {
    try {
      const [row] = await this.executor(tx)
        .insert(certificates)
        .values(input)
        .returning();
      if (!row) throw new ConflictError("Failed to insert certificate");
      return row;
    } catch (err: unknown) {
      if (isUniqueViolation(err)) {
        throw new ConflictError(
          "A VALID certificate already exists for this candidate and course",
          err,
        );
      }
      throw err;
    }
  }

  async findById(
    id: string,
    tx?: IssuanceTx,
  ): Promise<CertificateRow | undefined> {
    const [row] = await this.executor(tx)
      .select()
      .from(certificates)
      .where(eq(certificates.id, id))
      .limit(1);
    return row;
  }

  async listByBatch(batchId: string): Promise<CertificateRow[]> {
    return this.db
      .select()
      .from(certificates)
      .where(eq(certificates.batchId, batchId))
      .orderBy(asc(certificates.issuedAt));
  }

  async findByNumber(
    certificateNumber: string,
    tx?: IssuanceTx,
  ): Promise<CertificateRow | undefined> {
    const [row] = await this.executor(tx)
      .select()
      .from(certificates)
      .where(eq(certificates.certificateNumber, certificateNumber))
      .limit(1);
    return row;
  }

  async requireById(id: string, tx?: IssuanceTx): Promise<CertificateRow> {
    const row = await this.findById(id, tx);
    if (!row) throw new NotFoundError(`Certificate ${id} not found`);
    return row;
  }

  async requireByNumber(
    certificateNumber: string,
    tx?: IssuanceTx,
  ): Promise<CertificateRow> {
    const row = await this.findByNumber(certificateNumber, tx);
    if (!row) {
      throw new NotFoundError(`Certificate ${certificateNumber} not found`);
    }
    return row;
  }

  async markCancelled(
    id: string,
    nextVersion: number,
    tx?: IssuanceTx,
  ): Promise<CertificateRow> {
    const [row] = await this.executor(tx)
      .update(certificates)
      .set({
        status: CERTIFICATE_STATUS.CANCELLED,
        aggregateVersion: nextVersion,
      })
      .where(eq(certificates.id, id))
      .returning();
    if (!row) throw new NotFoundError(`Certificate ${id} not found`);
    return row;
  }

  async markReplaced(
    id: string,
    replacedByNumber: string,
    nextVersion: number,
    tx?: IssuanceTx,
  ): Promise<CertificateRow> {
    const [row] = await this.executor(tx)
      .update(certificates)
      .set({
        status: CERTIFICATE_STATUS.REPLACED,
        replacedByNumber,
        aggregateVersion: nextVersion,
      })
      .where(eq(certificates.id, id))
      .returning();
    if (!row) throw new NotFoundError(`Certificate ${id} not found`);
    return row;
  }

  /** Append-only: INSERT only — no UPDATE/DELETE methods for certificate_events. */
  async appendEvent(
    input: AppendCertificateEventInput,
    tx?: IssuanceTx,
  ): Promise<CertificateEventRow> {
    const [row] = await this.executor(tx)
      .insert(certificateEvents)
      .values(input)
      .returning();
    if (!row) throw new ConflictError("Failed to append certificate event");
    return row;
  }

  async listEventsAfter(
    afterSeq: bigint,
    limit: number,
  ): Promise<CertificateEventRow[]> {
    return this.db
      .select()
      .from(certificateEvents)
      .where(gt(certificateEvents.seq, afterSeq))
      .orderBy(asc(certificateEvents.seq))
      .limit(limit);
  }

  async countEvents(): Promise<number> {
    const rows = await this.db.select({ seq: certificateEvents.seq }).from(
      certificateEvents,
    );
    return rows.length;
  }

  async countCertificates(): Promise<number> {
    const rows = await this.db.select({ id: certificates.id }).from(certificates);
    return rows.length;
  }

  async stageCorrectionIntent(
    input: {
      correctionId: string;
      certificateId: string;
      newCandidateName: string;
    },
    tx?: IssuanceTx,
  ): Promise<void> {
    await this.executor(tx)
      .insert(correctionIntents)
      .values(input)
      .onConflictDoUpdate({
        target: correctionIntents.correctionId,
        set: {
          certificateId: input.certificateId,
          newCandidateName: input.newCandidateName,
        },
      });
  }

  async findCorrectionIntent(
    correctionId: string,
    tx?: IssuanceTx,
  ): Promise<typeof correctionIntents.$inferSelect | undefined> {
    const [row] = await this.executor(tx)
      .select()
      .from(correctionIntents)
      .where(eq(correctionIntents.correctionId, correctionId))
      .limit(1);
    return row;
  }

  async findValidByCandidateCourse(
    candidateId: string,
    courseId: string,
    tx?: IssuanceTx,
  ): Promise<CertificateRow | undefined> {
    const [row] = await this.executor(tx)
      .select()
      .from(certificates)
      .where(
        and(
          eq(certificates.candidateId, candidateId),
          eq(certificates.courseId, courseId),
          eq(certificates.status, CERTIFICATE_STATUS.VALID),
        ),
      )
      .limit(1);
    return row;
  }
}

function isUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code =
    "code" in err
      ? String((err as { code?: unknown }).code)
      : "cause" in err &&
          err.cause &&
          typeof err.cause === "object" &&
          "code" in err.cause
        ? String((err.cause as { code?: unknown }).code)
        : "";
  return code === "23505";
}
