import { eq } from "drizzle-orm";
import type { WorkflowDb } from "../../common/db.js";
import type { CorrectionStatus } from "../../common/constants.js";
import { auditLogs, type AuditLogRow } from "../approvals/schema.js";
import {
  certificateCancellations,
  corrections,
  type CertificateCancellationRow,
  type CorrectionRow,
} from "./schema.js";

type Tx = Parameters<Parameters<WorkflowDb["transaction"]>[0]>[0];
type DbOrTx = WorkflowDb | Tx;

export class CorrectionsRepository {
  constructor(private readonly db: WorkflowDb) {}

  async insertCancellation(
    values: {
      certNo: string;
      certificateId: string;
      reason: string;
      requestedBy: string;
    },
    db: DbOrTx = this.db,
  ): Promise<CertificateCancellationRow> {
    const [row] = await db
      .insert(certificateCancellations)
      .values(values)
      .returning();
    if (!row) throw new Error("failed to insert cancellation");
    return row;
  }

  async insertAuditLog(
    values: {
      actorId: string;
      action: string;
      entityId: string;
      metadataJsonb?: Record<string, unknown>;
    },
    db: DbOrTx = this.db,
  ): Promise<AuditLogRow> {
    const [row] = await db.insert(auditLogs).values(values).returning();
    if (!row) throw new Error("failed to insert audit log");
    return row;
  }

  async insertCorrection(
    values: {
      candidateUserId: string;
      certNo: string;
      certificateId: string;
      correctedName: string;
      reason: string;
    },
    db: DbOrTx = this.db,
  ): Promise<CorrectionRow> {
    const [row] = await db.insert(corrections).values(values).returning();
    if (!row) throw new Error("failed to insert correction");
    return row;
  }

  async findCorrectionById(
    id: string,
    db: DbOrTx = this.db,
  ): Promise<CorrectionRow | undefined> {
    const [row] = await db
      .select()
      .from(corrections)
      .where(eq(corrections.id, id))
      .limit(1);
    return row;
  }

  async lockCorrectionById(
    id: string,
    tx: Tx,
  ): Promise<CorrectionRow | undefined> {
    const rows = await tx
      .select()
      .from(corrections)
      .where(eq(corrections.id, id))
      .for("update");
    return rows[0];
  }

  async decideCorrection(
    id: string,
    values: {
      status: CorrectionStatus;
      decidedBy: string;
      decisionReason?: string | null;
      decidedAt: Date;
    },
    db: DbOrTx = this.db,
  ): Promise<CorrectionRow> {
    const [row] = await db
      .update(corrections)
      .set({
        status: values.status,
        decidedBy: values.decidedBy,
        decisionReason: values.decisionReason ?? null,
        decidedAt: values.decidedAt,
      })
      .where(eq(corrections.id, id))
      .returning();
    if (!row) throw new Error("failed to decide correction");
    return row;
  }
}
