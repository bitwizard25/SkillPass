import { randomUUID } from "node:crypto";
import {
  ConflictError,
  DomainError,
  EVENT_TYPES,
  NotFoundError,
  ValidationError,
  type EventEnvelope,
} from "@skillpass/contracts";
import { ulid } from "ulid";
import { CERT_YEAR } from "../../common/config.js";
import {
  CERTIFICATE_EVENT_TYPES,
  CERTIFICATE_STATUS,
} from "../../common/constants.js";
import type { IssuanceDb, IssuanceTx } from "../../common/db.js";
import { courseShortCode, renderCertificatePdf } from "../../common/pdf.js";
import { outboxEvents } from "../../common/schema.js";
import { CertificatesRepository } from "./repository.js";
import type { CertificateRow } from "./schema.js";

export class CertificatesService {
  constructor(
    private readonly db: IssuanceDb,
    private readonly repo: CertificatesRepository,
  ) {}

  async getByNumber(certificateNumber: string): Promise<CertificateRow> {
    return this.repo.requireByNumber(certificateNumber);
  }

  async listForBatch(batchId: string): Promise<
    Array<{
      certificateNumber: string;
      candidateName: string;
      courseName: string;
      status: CertificateRow["status"];
      batchId: string;
      issuedAt: string;
    }>
  > {
    const rows = await this.repo.listByBatch(batchId);
    return rows.map((row) => ({
      certificateNumber: row.certificateNumber,
      candidateName: row.candidateName,
      courseName: row.courseName,
      status: row.status,
      batchId: row.batchId,
      issuedAt: row.issuedAt.toISOString(),
    }));
  }

  async stageCorrection(input: {
    correctionId: string;
    certificateId: string;
    newCandidateName: string;
  }): Promise<void> {
    if (!input.newCandidateName.trim()) {
      throw new ValidationError("newCandidateName is required");
    }
    await this.repo.requireById(input.certificateId);
    await this.repo.stageCorrectionIntent(input);
  }

  async cancelFromRequest(
    input: {
      certificateId: string;
      certificateNumber?: string;
      cancelledBy: string;
      reason: string;
    },
    tx?: IssuanceTx,
  ): Promise<CertificateRow> {
    const run = async (executor: IssuanceTx | IssuanceDb) => {
      const cert = await this.resolveCertificate(
        input.certificateId,
        input.certificateNumber,
        executor as IssuanceTx,
      );
      if (cert.status !== CERTIFICATE_STATUS.VALID) {
        throw new ConflictError(
          `Certificate ${cert.certificateNumber} is not VALID`,
        );
      }

      const nextVersion = cert.aggregateVersion + 1;
      const occurredAt = new Date();
      const eventId = randomUUID();
      const correlationId = randomUUID();

      const updated = await this.repo.markCancelled(
        cert.id,
        nextVersion,
        executor as IssuanceTx,
      );

      const envelope: EventEnvelope = {
        eventId,
        eventType: EVENT_TYPES.CERTIFICATE_CANCELLED,
        schemaVersion: 1,
        occurredAt: occurredAt.toISOString(),
        correlationId,
        causationId: null,
        aggregateId: cert.id,
        aggregateVersion: nextVersion,
        payload: {
          certificateId: cert.id,
          cancelledBy: input.cancelledBy,
          reason: input.reason,
          certificateNumber: cert.certificateNumber,
          candidateName: cert.candidateName,
          courseName: cert.courseName,
        },
      };

      await this.repo.appendEvent(
        {
          eventId,
          certificateNumber: cert.certificateNumber,
          eventType: CERTIFICATE_EVENT_TYPES.CANCELLED,
          aggregateVersion: nextVersion,
          payloadJsonb: envelope.payload as unknown as Record<string, unknown>,
          occurredAt,
        },
        executor as IssuanceTx,
      );

      await (executor as IssuanceDb).insert(outboxEvents).values({
        eventId,
        eventType: EVENT_TYPES.CERTIFICATE_CANCELLED,
        aggregateId: cert.id,
        correlationId,
        envelope,
      });

      return updated;
    };

    if (tx) return run(tx);
    return this.db.transaction(async (inner) => run(inner));
  }

  async replaceFromCorrection(
    input: {
      certificateId: string;
      certificateNumber?: string;
      correctionId: string;
      approvedBy: string;
      newCandidateName?: string;
    },
    tx?: IssuanceTx,
  ): Promise<{ oldCert: CertificateRow; newCert: CertificateRow }> {
    const intent = await this.repo.findCorrectionIntent(input.correctionId, tx);
    const newCandidateName =
      input.newCandidateName?.trim() || intent?.newCandidateName;
    if (!newCandidateName) {
      throw new ValidationError(
        `No correction intent name for correction ${input.correctionId}`,
      );
    }

    const oldCert = await this.resolveCertificate(
      input.certificateId,
      input.certificateNumber,
      tx,
    );
    if (oldCert.status !== CERTIFICATE_STATUS.VALID) {
      throw new ConflictError(
        `Certificate ${oldCert.certificateNumber} is not VALID`,
      );
    }

    const issuedAt = new Date();
    const newCertificateId = randomUUID();
    const short = courseShortCode(oldCert.courseId, oldCert.courseName);
    const newCertificateNumber = `NSM-${String(CERT_YEAR)}-${short}-${ulid()}`;
    const pdfPath = await renderCertificatePdf({
      certificateNumber: newCertificateNumber,
      candidateName: newCandidateName,
      courseName: oldCert.courseName,
      issuedAt,
    });

    const oldNextVersion = oldCert.aggregateVersion + 1;
    const newAggregateVersion = 1;
    const correlationId = randomUUID();
    const replacedEventId = randomUUID();
    const issuedEventId = randomUUID();

    const replacedEnvelope: EventEnvelope = {
      eventId: replacedEventId,
      eventType: EVENT_TYPES.CERTIFICATE_REPLACED,
      schemaVersion: 1,
      occurredAt: issuedAt.toISOString(),
      correlationId,
      causationId: null,
      aggregateId: oldCert.id,
      aggregateVersion: oldNextVersion,
      payload: {
        oldCertificateId: oldCert.id,
        newCertificateId,
        replacedBy: input.approvedBy,
        certificateNumber: oldCert.certificateNumber,
        replacedByNumber: newCertificateNumber,
        candidateName: oldCert.candidateName,
        courseName: oldCert.courseName,
      },
    };

    const issuedEnvelope: EventEnvelope = {
      eventId: issuedEventId,
      eventType: EVENT_TYPES.CERTIFICATE_ISSUED,
      schemaVersion: 1,
      occurredAt: issuedAt.toISOString(),
      correlationId,
      causationId: replacedEventId,
      aggregateId: newCertificateId,
      aggregateVersion: newAggregateVersion,
      payload: {
        certificateId: newCertificateId,
        batchId: oldCert.batchId,
        holderId: oldCert.candidateId,
        issuedAt: issuedAt.toISOString(),
        certificateNumber: newCertificateNumber,
        candidateName: newCandidateName,
        courseName: oldCert.courseName,
        phone: oldCert.candidatePhone,
      },
    };

    const apply = async (executor: IssuanceTx) => {
      const marked = await this.repo.markReplaced(
        oldCert.id,
        newCertificateNumber,
        oldNextVersion,
        executor,
      );

      const created = await this.repo.insertCertificate(
        {
          id: newCertificateId,
          certificateNumber: newCertificateNumber,
          batchId: oldCert.batchId,
          candidateId: oldCert.candidateId,
          courseId: oldCert.courseId,
          candidateName: newCandidateName,
          candidatePhone: oldCert.candidatePhone,
          courseName: oldCert.courseName,
          status: CERTIFICATE_STATUS.VALID,
          aggregateVersion: newAggregateVersion,
          pdfPath,
          issuedAt,
        },
        executor,
      );

      await this.repo.appendEvent(
        {
          eventId: replacedEventId,
          certificateNumber: oldCert.certificateNumber,
          eventType: CERTIFICATE_EVENT_TYPES.REPLACED,
          aggregateVersion: oldNextVersion,
          payloadJsonb:
            replacedEnvelope.payload as unknown as Record<string, unknown>,
          occurredAt: issuedAt,
        },
        executor,
      );

      await this.repo.appendEvent(
        {
          eventId: issuedEventId,
          certificateNumber: newCertificateNumber,
          eventType: CERTIFICATE_EVENT_TYPES.ISSUED,
          aggregateVersion: newAggregateVersion,
          payloadJsonb:
            issuedEnvelope.payload as unknown as Record<string, unknown>,
          occurredAt: issuedAt,
        },
        executor,
      );

      await executor.insert(outboxEvents).values([
        {
          eventId: replacedEventId,
          eventType: EVENT_TYPES.CERTIFICATE_REPLACED,
          aggregateId: oldCert.id,
          correlationId,
          envelope: replacedEnvelope,
        },
        {
          eventId: issuedEventId,
          eventType: EVENT_TYPES.CERTIFICATE_ISSUED,
          aggregateId: newCertificateId,
          correlationId,
          envelope: issuedEnvelope,
        },
      ]);

      return { oldCert: marked, newCert: created };
    };

    if (tx) return apply(tx);
    return this.db.transaction(async (inner) => apply(inner));
  }

  async issueDuplicateForInvariant(
    candidateId: string,
    courseId: string,
  ): Promise<never> {
    const existing = await this.repo.findValidByCandidateCourse(
      candidateId,
      courseId,
    );
    if (!existing) {
      throw new NotFoundError("No VALID certificate to duplicate against");
    }

    const issuedAt = new Date();
    const certificateId = randomUUID();
    const short = courseShortCode(courseId, existing.courseName);
    const certificateNumber = `NSM-${String(CERT_YEAR)}-${short}-${ulid()}`;

    try {
      await this.repo.insertCertificate({
        id: certificateId,
        certificateNumber,
        batchId: existing.batchId,
        candidateId,
        courseId,
        candidateName: existing.candidateName,
        candidatePhone: existing.candidatePhone,
        courseName: existing.courseName,
        status: CERTIFICATE_STATUS.VALID,
        aggregateVersion: 1,
        pdfPath: existing.pdfPath,
        issuedAt,
      });
    } catch (err: unknown) {
      if (err instanceof ConflictError) throw err;
      throw new DomainError("Unexpected duplicate insert failure", {
        cause: err,
      });
    }

    throw new DomainError("Expected unique violation was not raised");
  }

  private async resolveCertificate(
    certificateId: string,
    certificateNumber: string | undefined,
    tx?: IssuanceTx,
  ): Promise<CertificateRow> {
    const byId = await this.repo.findById(certificateId, tx);
    if (byId) return byId;
    if (certificateNumber) {
      const byNumber = await this.repo.findByNumber(certificateNumber, tx);
      if (byNumber) return byNumber;
    }
    throw new NotFoundError(`Certificate ${certificateNumber ?? certificateId} not found`);
  }

  async listEvents(afterSeq: bigint, limit: number) {
    return this.repo.listEventsAfter(afterSeq, limit);
  }
}
