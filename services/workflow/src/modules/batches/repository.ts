import { desc, eq } from "drizzle-orm";
import type { WorkflowDb } from "../../common/db.js";
import type { BatchStatus } from "../../common/constants.js";
import {
  batchCandidates,
  batches,
  type BatchCandidateRow,
  type BatchRow,
} from "./schema.js";

type Tx = Parameters<Parameters<WorkflowDb["transaction"]>[0]>[0];
type DbOrTx = WorkflowDb | Tx;

export class BatchesRepository {
  constructor(private readonly db: WorkflowDb) {}

  async insertBatch(
    values: {
      courseId: string;
      centreId: string;
      districtId: string;
      createdBy: string;
      status?: BatchStatus;
    },
    db: DbOrTx = this.db,
  ): Promise<BatchRow> {
    const [row] = await db
      .insert(batches)
      .values({
        courseId: values.courseId,
        centreId: values.centreId,
        districtId: values.districtId,
        createdBy: values.createdBy,
        status: values.status ?? "DRAFT",
      })
      .returning();
    if (!row) throw new Error("failed to insert batch");
    return row;
  }

  async listRecent(limit: number, db: DbOrTx = this.db): Promise<BatchRow[]> {
    return db
      .select()
      .from(batches)
      .orderBy(desc(batches.updatedAt))
      .limit(limit);
  }

  async findById(
    batchId: string,
    db: DbOrTx = this.db,
  ): Promise<BatchRow | undefined> {
    const [row] = await db
      .select()
      .from(batches)
      .where(eq(batches.id, batchId))
      .limit(1);
    return row;
  }

  async lockById(batchId: string, tx: Tx): Promise<BatchRow | undefined> {
    const rows = await tx
      .select()
      .from(batches)
      .where(eq(batches.id, batchId))
      .for("update");
    return rows[0];
  }

  async updateBatch(
    batchId: string,
    values: Partial<{
      status: BatchStatus;
      ruleVersionId: string | null;
      candidateCount: number;
      version: number;
      assignedTo: string | null;
      slaDeadlineAt: Date | null;
      updatedAt: Date;
    }>,
    db: DbOrTx = this.db,
  ): Promise<BatchRow> {
    const [row] = await db
      .update(batches)
      .set({ ...values, updatedAt: values.updatedAt ?? new Date() })
      .where(eq(batches.id, batchId))
      .returning();
    if (!row) throw new Error("failed to update batch");
    return row;
  }

  async deleteCandidates(batchId: string, db: DbOrTx = this.db): Promise<void> {
    await db.delete(batchCandidates).where(eq(batchCandidates.batchId, batchId));
  }

  async bulkInsertCandidates(
    rows: Array<{
      batchId: string;
      name: string;
      phone: string;
      attendancePct: string;
      marksPct: string;
      practicalMarks: string | null;
      qualifies: boolean;
      evaluationReason: string;
    }>,
    db: DbOrTx = this.db,
  ): Promise<BatchCandidateRow[]> {
    if (rows.length === 0) return [];
    return db.insert(batchCandidates).values(rows).returning();
  }

  async listCandidates(
    batchId: string,
    db: DbOrTx = this.db,
  ): Promise<BatchCandidateRow[]> {
    return db
      .select()
      .from(batchCandidates)
      .where(eq(batchCandidates.batchId, batchId));
  }

  async countCandidates(
    batchId: string,
    db: DbOrTx = this.db,
  ): Promise<number> {
    const rows = await db
      .select({ id: batchCandidates.id })
      .from(batchCandidates)
      .where(eq(batchCandidates.batchId, batchId));
    return rows.length;
  }

  async findCandidate(
    batchId: string,
    candidateId: string,
    db: DbOrTx = this.db,
  ): Promise<BatchCandidateRow | undefined> {
    const [row] = await db
      .select()
      .from(batchCandidates)
      .where(eq(batchCandidates.id, candidateId))
      .limit(1);
    if (!row || row.batchId !== batchId) return undefined;
    return row;
  }

  async overrideCandidate(
    candidateId: string,
    values: { qualifies: boolean; overrideBy: string; overrideReason: string },
    db: DbOrTx = this.db,
  ): Promise<BatchCandidateRow> {
    const [row] = await db
      .update(batchCandidates)
      .set({
        qualifies: values.qualifies,
        overrideBy: values.overrideBy,
        overrideReason: values.overrideReason,
        evaluationReason: `override: ${values.overrideReason}`,
      })
      .where(eq(batchCandidates.id, candidateId))
      .returning();
    if (!row) throw new Error("failed to override candidate");
    return row;
  }

  async findOverdueBatches(now: Date, db: DbOrTx = this.db): Promise<BatchRow[]> {
    const rows = await db.select().from(batches);
    return rows.filter(
      (b) =>
        b.slaDeadlineAt !== null &&
        b.slaDeadlineAt.getTime() < now.getTime() &&
        (b.status === "DISTRICT_REVIEW" ||
          b.status === "QUALITY_REVIEW" ||
          b.status === "STATE_REVIEW" ||
          b.status === "SUBMITTED"),
    );
  }
}
