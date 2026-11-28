import { and, eq } from "drizzle-orm";
import type { IssuanceDb, IssuanceTx } from "../../common/db.js";
import { JOB_STATUS } from "../../common/constants.js";
import { issuanceJobs, type IssuanceJobRow } from "./schema.js";

type DbLike = IssuanceDb | IssuanceTx;

export type EnqueueCandidateInput = {
  batchId: string;
  candidateId: string;
  courseId: string;
  candidateName: string;
  candidatePhone: string;
  courseName: string;
  qualifies?: boolean | undefined;
  overrideReason?: string | undefined;
};

export class JobsRepository {
  constructor(private readonly db: IssuanceDb) {}

  private executor(tx?: IssuanceTx): DbLike {
    return tx ?? this.db;
  }

  async enqueueCandidates(
    candidates: EnqueueCandidateInput[],
    tx?: IssuanceTx,
  ): Promise<number> {
    if (candidates.length === 0) return 0;
    const exe = this.executor(tx);
    for (const c of candidates) {
      await exe
        .insert(issuanceJobs)
        .values({
          batchId: c.batchId,
          candidateId: c.candidateId,
          courseId: c.courseId,
          candidateName: c.candidateName,
          candidatePhone: c.candidatePhone,
          courseName: c.courseName,
          status: JOB_STATUS.PENDING,
          error: null,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [issuanceJobs.batchId, issuanceJobs.candidateId],
          set: {
            status: JOB_STATUS.PENDING,
            error: null,
            courseId: c.courseId,
            candidateName: c.candidateName,
            candidatePhone: c.candidatePhone,
            courseName: c.courseName,
            updatedAt: new Date(),
          },
        });
    }
    return candidates.length;
  }

  async listPendingByBatch(
    batchId?: string,
    tx?: IssuanceTx,
  ): Promise<IssuanceJobRow[]> {
    const exe = this.executor(tx);
    if (batchId) {
      return exe
        .select()
        .from(issuanceJobs)
        .where(
          and(
            eq(issuanceJobs.batchId, batchId),
            eq(issuanceJobs.status, JOB_STATUS.PENDING),
          ),
        );
    }
    return exe
      .select()
      .from(issuanceJobs)
      .where(eq(issuanceJobs.status, JOB_STATUS.PENDING));
  }

  async markCompleted(
    batchId: string,
    candidateId: string,
    tx?: IssuanceTx,
  ): Promise<void> {
    await this.executor(tx)
      .update(issuanceJobs)
      .set({
        status: JOB_STATUS.COMPLETED,
        error: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(issuanceJobs.batchId, batchId),
          eq(issuanceJobs.candidateId, candidateId),
        ),
      );
  }

  async markFailed(
    batchId: string,
    candidateId: string,
    error: string,
    tx?: IssuanceTx,
  ): Promise<void> {
    await this.executor(tx)
      .update(issuanceJobs)
      .set({
        status: JOB_STATUS.FAILED,
        error,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(issuanceJobs.batchId, batchId),
          eq(issuanceJobs.candidateId, candidateId),
        ),
      );
  }

  async countByStatus(status: string, batchId?: string): Promise<number> {
    const rows = batchId
      ? await this.db
          .select()
          .from(issuanceJobs)
          .where(
            and(
              eq(issuanceJobs.batchId, batchId),
              eq(issuanceJobs.status, status as typeof JOB_STATUS.PENDING),
            ),
          )
      : await this.db
          .select()
          .from(issuanceJobs)
          .where(eq(issuanceJobs.status, status as typeof JOB_STATUS.PENDING));
    return rows.length;
  }

  async ensurePendingForBatch(batchId: string, tx?: IssuanceTx): Promise<void> {
    await this.executor(tx)
      .update(issuanceJobs)
      .set({
        status: JOB_STATUS.PENDING,
        error: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(issuanceJobs.batchId, batchId),
          eq(issuanceJobs.status, JOB_STATUS.FAILED),
        ),
      );
  }
}
