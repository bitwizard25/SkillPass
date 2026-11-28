import { randomUUID } from "node:crypto";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@skillpass/contracts";
import {
  DISTRICT_QUORUM,
  LARGE_BATCH_THRESHOLD,
  STAGE_SLA_SECONDS,
} from "../../common/config.js";
import type { ApprovalDecision, BatchStatus } from "../../common/constants.js";
import { getDb } from "../../common/db.js";
import { EVENT_TYPES, insertOutboxEvent } from "../../common/outbox.js";
import type { AuthenticatedUser } from "../auth/service.js";
import type { BatchesRepository } from "../batches/repository.js";
import type { BatchRow } from "../batches/schema.js";
import type { CoursesRepository } from "../courses/repository.js";
import type { DelegationsService } from "../delegations/service.js";
import type { ApprovalsRepository } from "./repository.js";
import type { BatchApprovalRow } from "./schema.js";

export class ApprovalsService {
  constructor(
    private readonly approvals: ApprovalsRepository,
    private readonly batches: BatchesRepository,
    private readonly delegations: DelegationsService,
    private readonly courses: CoursesRepository,
  ) {}

  async submitBatch(
    user: AuthenticatedUser,
    batchId: string,
    correlationId = randomUUID(),
  ): Promise<BatchRow> {
    if (user.role !== "TRAINING_CENTRE") {
      throw new ForbiddenError("Only training centres can submit batches");
    }

    const db = getDb();
    return db.transaction(async (tx) => {
      const batch = await this.batches.lockById(batchId, tx);
      if (!batch) throw new NotFoundError("Batch not found");
      if (batch.centreId !== user.centreId) {
        throw new ForbiddenError("Not your batch");
      }
      if (batch.status !== "DRAFT") {
        throw new ConflictError("Batch is not in DRAFT");
      }
      if (batch.candidateCount < 1) {
        throw new ValidationError("Batch has no candidates");
      }

      const nextVersion = batch.version + 1;
      const slaDeadlineAt = new Date(Date.now() + STAGE_SLA_SECONDS * 1000);
      const updated = await this.batches.updateBatch(
        batchId,
        {
          status: "DISTRICT_REVIEW",
          version: nextVersion,
          slaDeadlineAt,
          assignedTo: null,
        },
        tx,
      );

      await insertOutboxEvent(tx, {
        eventType: EVENT_TYPES.BATCH_SUBMITTED,
        aggregateId: batchId,
        aggregateVersion: nextVersion,
        correlationId,
        payload: {
          batchId,
          submittedBy: user.id,
          districtId: batch.districtId,
          itemCount: batch.candidateCount,
        },
      });

      return updated;
    });
  }

  async recordDecision(
    user: AuthenticatedUser,
    input: {
      batchId: string;
      decision: ApprovalDecision;
      reason?: string;
      expectedVersion?: number;
      actAsDelegatorId?: string;
      correlationId?: string;
    },
  ): Promise<{
    batch: BatchRow;
    approval: BatchApprovalRow;
    transitioned: boolean;
    ruleVersionId: string;
  }> {
    const correlationId = input.correlationId ?? randomUUID();

    // AUDIT / Invariant #3: delegation validity checked BEFORE any write transaction
    let actedAsDelegateFor: string | null = null;
    if (input.actAsDelegatorId) {
      const batchPeek = await this.batches.findById(input.batchId);
      if (!batchPeek) throw new NotFoundError("Batch not found");
      await this.delegations.assertCanActAsDelegator({
        actorId: user.id,
        delegatorId: input.actAsDelegatorId,
        districtId: batchPeek.districtId,
      });
      actedAsDelegateFor = input.actAsDelegatorId;
    }

    assertRoleCanDecide(user.role, input.actAsDelegatorId);

    const db = getDb();
    return db.transaction(async (tx) => {
      // Invariant #1: FOR UPDATE wraps approval count check AND stage transition
      const batch = await this.batches.lockById(input.batchId, tx);
      if (!batch) throw new NotFoundError("Batch not found");
      if (
        input.expectedVersion !== undefined &&
        batch.version !== input.expectedVersion
      ) {
        throw new ConflictError("Batch version conflict", {
          expected: input.expectedVersion,
          actual: batch.version,
        });
      }

      const stage = batch.status;
      if (
        stage !== "DISTRICT_REVIEW" &&
        stage !== "QUALITY_REVIEW" &&
        stage !== "STATE_REVIEW"
      ) {
        throw new ForbiddenError(`Cannot decide at status ${stage}`);
      }
      if (!batch.ruleVersionId) {
        throw new ValidationError(
          "Decision requires a pinned rule version",
        );
      }

      assertStageRole(stage, user.role, Boolean(actedAsDelegateFor));

      const prior = await this.approvals.listApprovals(batch.id, tx);
      const alreadyDecided = prior.some(
        (row) => row.stage === stage && row.actorId === user.id,
      );
      if (alreadyDecided) {
        throw new ConflictError(
          "You already decided this batch at this stage. A different officer must approve.",
        );
      }

      await this.approvals.insertAuditLog(
        {
          actorId: user.id,
          action: "BATCH_DECISION",
          entityId: batch.id,
          ruleVersionId: batch.ruleVersionId,
          metadataJsonb: {
            decision: input.decision,
            stage,
            actedAsDelegateFor,
          },
        },
        tx,
      );

      const approval = await this.approvals.insertApproval(
        {
          batchId: batch.id,
          stage,
          actorId: user.id,
          decision: input.decision,
          ...(input.reason !== undefined ? { reason: input.reason } : {}),
          actedAsDelegateFor,
        },
        tx,
      );

      let nextStatus: BatchStatus = stage;
      let transitioned = false;

      if (input.decision === "reject") {
        nextStatus = "REJECTED";
        transitioned = true;
      } else if (input.decision === "return") {
        nextStatus = "RETURNED";
        transitioned = true;
      } else if (input.decision === "approve") {
        const approveCount = await this.approvals.countApprovalsAtStage(
          batch.id,
          stage,
          "approve",
          tx,
        );
        transitioned = shouldTransition(stage, approveCount);
        if (transitioned) {
          nextStatus = nextStatusAfterApprove(stage, batch.candidateCount);
        }
      }

      const nextVersion = batch.version + 1;
      let updated = batch;

      await insertOutboxEvent(tx, {
        eventType: EVENT_TYPES.BATCH_DECISION_RECORDED,
        aggregateId: batch.id,
        aggregateVersion: nextVersion,
        correlationId,
        payload: {
          batchId: batch.id,
          decision:
            input.decision === "approve" ? "approve" : "reject",
          decidedBy: actedAsDelegateFor ?? user.id,
          ...(input.reason !== undefined ? { note: input.reason } : {}),
        },
      });

      if (transitioned) {
        updated = await this.batches.updateBatch(
          batch.id,
          {
            status: nextStatus,
            version: nextVersion,
            slaDeadlineAt:
              nextStatus === "APPROVED" ||
              nextStatus === "REJECTED" ||
              nextStatus === "RETURNED"
                ? null
                : new Date(Date.now() + STAGE_SLA_SECONDS * 1000),
            assignedTo: null,
          },
          tx,
        );

        if (nextStatus === "APPROVED") {
          const course = await this.courses.findCourseById(batch.courseId, tx);
          const people = await this.batches.listCandidates(batch.id, tx);
          const candidates = people
            .filter(
              (candidate) =>
                candidate.qualifies ||
                Boolean(candidate.overrideBy && candidate.overrideReason),
            )
            .map((candidate) => ({
              candidateId: candidate.id,
              courseId: batch.courseId,
              candidateName: candidate.name,
              candidatePhone: candidate.phone,
              courseName: course?.name ?? "Course",
              qualifies: true,
              ...(candidate.overrideReason
                ? { overrideReason: candidate.overrideReason }
                : {}),
            }));
          await insertOutboxEvent(tx, {
            eventType: EVENT_TYPES.BATCH_APPROVED,
            aggregateId: batch.id,
            aggregateVersion: nextVersion,
            correlationId,
            payload: {
              batchId: batch.id,
              approvedBy: actedAsDelegateFor ?? user.id,
              candidates,
            },
          });
        }
      } else {
        updated = await this.batches.updateBatch(
          batch.id,
          { version: nextVersion },
          tx,
        );
      }

      return {
        batch: updated,
        approval,
        transitioned,
        ruleVersionId: batch.ruleVersionId,
      };
    });
  }

  async overrideCandidate(
    user: AuthenticatedUser,
    input: {
      batchId: string;
      candidateId: string;
      qualifies: boolean;
      overrideReason: string;
    },
  ) {
    if (user.role !== "STATE_OFFICER") {
      throw new ForbiddenError("Only state officers can override");
    }
    if (!input.overrideReason.trim()) {
      throw new ValidationError("override_reason is required");
    }

    const db = getDb();
    return db.transaction(async (tx) => {
      const batch = await this.batches.findById(input.batchId, tx);
      if (!batch) throw new NotFoundError("Batch not found");
      const candidate = await this.batches.findCandidate(
        input.batchId,
        input.candidateId,
        tx,
      );
      if (!candidate) throw new NotFoundError("Candidate not found");

      const updated = await this.batches.overrideCandidate(
        input.candidateId,
        {
          qualifies: input.qualifies,
          overrideBy: user.id,
          overrideReason: input.overrideReason.trim(),
        },
        tx,
      );

      await this.approvals.insertAuditLog(
        {
          actorId: user.id,
          action: "CANDIDATE_OVERRIDE",
          entityId: input.candidateId,
          ruleVersionId: batch.ruleVersionId,
          metadataJsonb: {
            batchId: input.batchId,
            qualifies: input.qualifies,
            overrideReason: input.overrideReason.trim(),
          },
        },
        tx,
      );

      return updated;
    });
  }

  /**
   * Moment #9: overdue batches get reassigned to an active delegate or
   * escalated to STATE_OFFICE (STATE_REVIEW) with batch.escalated outbox.
   */
  async runSlaWatchdogOnce(now = new Date()): Promise<number> {
    const overdue = await this.batches.findOverdueBatches(now);
    let handled = 0;
    const db = getDb();

    for (const batch of overdue) {
      await db.transaction(async (tx) => {
        const locked = await this.batches.lockById(batch.id, tx);
        if (!locked?.slaDeadlineAt) return;
        if (locked.slaDeadlineAt.getTime() >= now.getTime()) return;
        if (
          locked.status !== "DISTRICT_REVIEW" &&
          locked.status !== "QUALITY_REVIEW" &&
          locked.status !== "STATE_REVIEW" &&
          locked.status !== "SUBMITTED"
        ) {
          return;
        }

        const fromLevel = locked.status;
        const assigneeId = locked.assignedTo;
        let toLevel: BatchStatus = "STATE_REVIEW";
        let assignedTo: string | null = null;

        if (assigneeId) {
          const delegate = await this.delegations.findActiveDelegateFor(
            assigneeId,
            locked.districtId,
            now,
          );
          if (delegate) {
            assignedTo = delegate.delegateId;
            toLevel = locked.status === "SUBMITTED" ? "DISTRICT_REVIEW" : locked.status;
          }
        }

        const nextVersion = locked.version + 1;
        await this.batches.updateBatch(
          locked.id,
          {
            status: toLevel,
            version: nextVersion,
            assignedTo,
            slaDeadlineAt: new Date(now.getTime() + STAGE_SLA_SECONDS * 1000),
          },
          tx,
        );

        await insertOutboxEvent(tx, {
          eventType: EVENT_TYPES.BATCH_ESCALATED,
          aggregateId: locked.id,
          aggregateVersion: nextVersion,
          correlationId: randomUUID(),
          payload: {
            batchId: locked.id,
            fromLevel,
            toLevel: assignedTo ? toLevel : "STATE_OFFICE",
            reason: "SLA deadline exceeded",
          },
        });

        handled += 1;
      });
    }

    return handled;
  }
}

function assertRoleCanDecide(
  role: AuthenticatedUser["role"],
  actAsDelegatorId?: string,
): void {
  if (actAsDelegatorId) {
    // Delegate may be any authenticated officer acting for a district officer
    return;
  }
  if (
    role !== "DISTRICT_OFFICER" &&
    role !== "QUALITY_REVIEWER" &&
    role !== "STATE_OFFICER"
  ) {
    throw new ForbiddenError("Role cannot record approvals");
  }
}

function assertStageRole(
  stage: BatchStatus,
  role: AuthenticatedUser["role"],
  actingAsDelegate: boolean,
): void {
  if (stage === "DISTRICT_REVIEW") {
    if (role !== "DISTRICT_OFFICER" && !actingAsDelegate) {
      throw new ForbiddenError("District review requires district officer");
    }
    return;
  }
  if (stage === "QUALITY_REVIEW" && role !== "QUALITY_REVIEWER") {
    throw new ForbiddenError("Quality review requires quality reviewer");
  }
  if (stage === "STATE_REVIEW" && role !== "STATE_OFFICER") {
    throw new ForbiddenError("State review requires state officer");
  }
}

function shouldTransition(stage: BatchStatus, approveCount: number): boolean {
  if (stage === "DISTRICT_REVIEW") {
    return approveCount >= DISTRICT_QUORUM;
  }
  return approveCount >= 1;
}

function nextStatusAfterApprove(
  stage: BatchStatus,
  candidateCount: number,
): BatchStatus {
  if (stage === "DISTRICT_REVIEW") {
    return candidateCount >= LARGE_BATCH_THRESHOLD
      ? "QUALITY_REVIEW"
      : "STATE_REVIEW";
  }
  if (stage === "QUALITY_REVIEW") return "STATE_REVIEW";
  if (stage === "STATE_REVIEW") return "APPROVED";
  return stage;
}
