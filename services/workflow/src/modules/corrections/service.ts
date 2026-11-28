import { randomUUID } from "node:crypto";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@skillpass/contracts";
import { getDb } from "../../common/db.js";
import { EVENT_TYPES, insertOutboxEvent } from "../../common/outbox.js";
import type { AuthenticatedUser } from "../auth/service.js";
import { certificateIdFromCertNo } from "./certificate-id.js";
import type { CorrectionsRepository } from "./repository.js";
import type {
  CertificateCancellationRow,
  CorrectionRow,
} from "./schema.js";

export class CorrectionsService {
  constructor(private readonly repo: CorrectionsRepository) {}

  async requestCancel(
    user: AuthenticatedUser,
    input: {
      certNo: string;
      reason: string;
      correlationId?: string;
    },
  ): Promise<CertificateCancellationRow> {
    if (user.role !== "STATE_OFFICER") {
      throw new ForbiddenError("Only state officers can cancel certificates");
    }
    const reason = input.reason.trim();
    if (!reason) throw new ValidationError("reason is required");
    const certNo = input.certNo.trim();
    if (!certNo) throw new ValidationError("certNo is required");

    const certificateId = certificateIdFromCertNo(certNo);
    const correlationId = input.correlationId ?? randomUUID();
    const db = getDb();

    return db.transaction(async (tx) => {
      const cancellation = await this.repo.insertCancellation(
        {
          certNo,
          certificateId,
          reason,
          requestedBy: user.id,
        },
        tx,
      );

      await this.repo.insertAuditLog(
        {
          actorId: user.id,
          action: "certificate.cancel_requested",
          entityId: certificateId,
          metadataJsonb: { certNo, reason, cancellationId: cancellation.id },
        },
        tx,
      );

      await insertOutboxEvent(tx, {
        eventType: EVENT_TYPES.CERTIFICATE_CANCEL_REQUESTED,
        aggregateId: certificateId,
        aggregateVersion: 1,
        correlationId,
        payload: {
          certificateId,
          requestedBy: user.id,
          reason,
          certificateNumber: certNo,
        },
      });

      return cancellation;
    });
  }

  async submitCorrection(
    user: AuthenticatedUser,
    input: {
      certNo: string;
      correctedName: string;
      reason: string;
      certificateId?: string;
    },
  ): Promise<CorrectionRow> {
    if (user.role !== "CANDIDATE") {
      throw new ForbiddenError("Only candidates can submit corrections");
    }
    const certNo = input.certNo.trim();
    const correctedName = input.correctedName.trim();
    const reason = input.reason.trim();
    if (!certNo) throw new ValidationError("certNo is required");
    if (!correctedName) throw new ValidationError("correctedName is required");
    if (!reason) throw new ValidationError("reason is required");

    const certificateId =
      input.certificateId?.trim() || certificateIdFromCertNo(certNo);

    return this.repo.insertCorrection({
      candidateUserId: user.id,
      certNo,
      certificateId,
      correctedName,
      reason,
    });
  }

  async decideCorrection(
    user: AuthenticatedUser,
    input: {
      correctionId: string;
      decision: "approve" | "reject";
      reason?: string;
      correlationId?: string;
    },
  ): Promise<CorrectionRow> {
    if (user.role !== "STATE_OFFICER") {
      throw new ForbiddenError("Only state officers can decide corrections");
    }
    if (input.decision !== "approve" && input.decision !== "reject") {
      throw new ValidationError("decision must be approve or reject");
    }

    const correlationId = input.correlationId ?? randomUUID();
    const db = getDb();

    return db.transaction(async (tx) => {
      const correction = await this.repo.lockCorrectionById(
        input.correctionId,
        tx,
      );
      if (!correction) throw new NotFoundError("Correction not found");
      if (correction.status !== "PENDING") {
        throw new ConflictError("Correction already decided");
      }

      const status = input.decision === "approve" ? "APPROVED" : "REJECTED";
      const decided = await this.repo.decideCorrection(
        correction.id,
        {
          status,
          decidedBy: user.id,
          decisionReason: input.reason?.trim() || null,
          decidedAt: new Date(),
        },
        tx,
      );

      if (input.decision === "approve") {
        await insertOutboxEvent(tx, {
          eventType: EVENT_TYPES.CERTIFICATE_CORRECTION_APPROVED,
          aggregateId: correction.certificateId,
          aggregateVersion: 1,
          correlationId,
          payload: {
            certificateId: correction.certificateId,
            correctionId: correction.id,
            approvedBy: user.id,
            certificateNumber: correction.certNo,
            newCandidateName: correction.correctedName,
          },
        });
      }

      return decided;
    });
  }
}
