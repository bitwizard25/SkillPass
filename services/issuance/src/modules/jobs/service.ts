import { randomUUID } from "node:crypto";
import {
  ConflictError,
  EVENT_TYPES,
  type EventEnvelope,
} from "@skillpass/contracts";
import { ulid } from "ulid";
import { CERT_YEAR } from "../../common/config.js";
import {
  CERTIFICATE_EVENT_TYPES,
  CERTIFICATE_STATUS,
  JOB_STATUS,
} from "../../common/constants.js";
import type { IssuanceDb, IssuanceTx } from "../../common/db.js";
import { courseShortCode, renderCertificatePdf } from "../../common/pdf.js";
import { outboxEvents } from "../../common/schema.js";
import { CertificatesRepository } from "../certificates/repository.js";
import {
  JobsRepository,
  type EnqueueCandidateInput,
} from "./repository.js";
import type { IssuanceJobRow } from "./schema.js";

export type ProcessJobsOptions = {
  batchId?: string;
  failAfter?: number;
};

export class IssuanceService {
  constructor(
    private readonly db: IssuanceDb,
    private readonly jobsRepo: JobsRepository,
    private readonly certsRepo: CertificatesRepository,
  ) {}

  async enqueueCandidates(
    batchId: string,
    candidates: Omit<EnqueueCandidateInput, "batchId">[],
    tx?: IssuanceTx,
  ): Promise<number> {
    const blocked = candidates.filter(
      (candidate) =>
        candidate.qualifies === false && !candidate.overrideReason?.trim(),
    );
    if (blocked.length > 0) {
      throw new ConflictError(
        "Non-qualifying candidate cannot be certified without a recorded State Officer override and reason",
      );
    }
    return this.jobsRepo.enqueueCandidates(
      candidates.map((c) => ({ ...c, batchId })),
      tx,
    );
  }

  async onBatchApproved(batchId: string, tx?: IssuanceTx): Promise<void> {
    await this.jobsRepo.ensurePendingForBatch(batchId, tx);
  }

  async processPendingJobs(
    options: ProcessJobsOptions = {},
  ): Promise<{ processed: number }> {
    const pending = await this.jobsRepo.listPendingByBatch(options.batchId);
    let processed = 0;

    for (const job of pending) {
      if (
        options.failAfter !== undefined &&
        processed >= options.failAfter
      ) {
        throw new Error(
          `Simulated crash after ${String(options.failAfter)} jobs`,
        );
      }
      await this.processOneJob(job);
      processed += 1;
    }

    return { processed };
  }

  async processOneJob(job: IssuanceJobRow): Promise<void> {
    const issuedAt = new Date();
    const certificateId = randomUUID();
    const short = courseShortCode(job.courseId, job.courseName);
    const certificateNumber = `NSM-${String(CERT_YEAR)}-${short}-${ulid()}`;
    const pdfPath = await renderCertificatePdf({
      certificateNumber,
      candidateName: job.candidateName,
      courseName: job.courseName,
      issuedAt,
    });

    const correlationId = randomUUID();
    const eventId = randomUUID();
    const aggregateVersion = 1;
    const envelope: EventEnvelope = {
      eventId,
      eventType: EVENT_TYPES.CERTIFICATE_ISSUED,
      schemaVersion: 1,
      occurredAt: issuedAt.toISOString(),
      correlationId,
      causationId: null,
      aggregateId: certificateId,
      aggregateVersion,
      payload: {
        certificateId,
        batchId: job.batchId,
        holderId: job.candidateId,
        issuedAt: issuedAt.toISOString(),
        certificateNumber,
        candidateName: job.candidateName,
        courseName: job.courseName,
        phone: job.candidatePhone,
      },
    };

    try {
      await this.db.transaction(async (tx) => {
        await this.certsRepo.insertCertificate(
          {
            id: certificateId,
            certificateNumber,
            batchId: job.batchId,
            candidateId: job.candidateId,
            courseId: job.courseId,
            candidateName: job.candidateName,
            candidatePhone: job.candidatePhone,
            courseName: job.courseName,
            status: CERTIFICATE_STATUS.VALID,
            aggregateVersion,
            pdfPath,
            issuedAt,
          },
          tx,
        );

        await this.certsRepo.appendEvent(
          {
            eventId,
            certificateNumber,
            eventType: CERTIFICATE_EVENT_TYPES.ISSUED,
            aggregateVersion,
            payloadJsonb: envelope.payload as unknown as Record<string, unknown>,
            occurredAt: issuedAt,
          },
          tx,
        );

        await tx.insert(outboxEvents).values({
          eventId,
          eventType: EVENT_TYPES.CERTIFICATE_ISSUED,
          aggregateId: certificateId,
          correlationId,
          envelope,
        });

        await this.jobsRepo.markCompleted(job.batchId, job.candidateId, tx);
      });
    } catch (err: unknown) {
      if (err instanceof ConflictError) {
        throw err;
      }
      const message = err instanceof Error ? err.message : "issuance failed";
      await this.jobsRepo.markFailed(job.batchId, job.candidateId, message);
      throw err;
    }
  }

  async countCompleted(batchId?: string): Promise<number> {
    return this.jobsRepo.countByStatus(JOB_STATUS.COMPLETED, batchId);
  }
}
