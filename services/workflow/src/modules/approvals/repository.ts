import { and, eq, sql } from "drizzle-orm";
import type { WorkflowDb } from "../../common/db.js";
import type { ApprovalDecision, BatchStatus } from "../../common/constants.js";
import {
  auditLogs,
  batchApprovals,
  type AuditLogRow,
  type BatchApprovalRow,
} from "./schema.js";

type Tx = Parameters<Parameters<WorkflowDb["transaction"]>[0]>[0];
type DbOrTx = WorkflowDb | Tx;

export class ApprovalsRepository {
  constructor(private readonly db: WorkflowDb) {}

  async insertApproval(
    values: {
      batchId: string;
      stage: BatchStatus;
      actorId: string;
      decision: ApprovalDecision;
      reason?: string;
      actedAsDelegateFor?: string | null;
    },
    db: DbOrTx = this.db,
  ): Promise<BatchApprovalRow> {
    const [row] = await db.insert(batchApprovals).values(values).returning();
    if (!row) throw new Error("failed to insert approval");
    return row;
  }

  async countApprovalsAtStage(
    batchId: string,
    stage: BatchStatus,
    decision: ApprovalDecision,
    db: DbOrTx = this.db,
  ): Promise<number> {
    const rows = await db
      .select({ id: batchApprovals.id })
      .from(batchApprovals)
      .where(
        and(
          eq(batchApprovals.batchId, batchId),
          eq(batchApprovals.stage, stage),
          eq(batchApprovals.decision, decision),
        ),
      );
    return rows.length;
  }

  async listApprovals(
    batchId: string,
    db: DbOrTx = this.db,
  ): Promise<BatchApprovalRow[]> {
    return db
      .select()
      .from(batchApprovals)
      .where(eq(batchApprovals.batchId, batchId));
  }

  async insertAuditLog(
    values: {
      actorId: string;
      action: string;
      entityId: string;
      ruleVersionId?: string | null;
      metadataJsonb?: Record<string, unknown>;
    },
    db: DbOrTx = this.db,
  ): Promise<AuditLogRow> {
    const [row] = await db.insert(auditLogs).values(values).returning();
    if (!row) throw new Error("failed to insert audit log");
    return row;
  }

  async countAuditLogs(
    entityId: string,
    db: DbOrTx = this.db,
  ): Promise<number> {
    const result = await db.execute<{ count: string }>(
      sql`select count(*)::text as count from audit_logs where entity_id = ${entityId}`,
    );
    const rows = result as unknown as { count: string }[];
    return Number(rows[0]?.count ?? 0);
  }
}
