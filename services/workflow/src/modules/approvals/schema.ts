import {
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import type { ApprovalDecision, BatchStatus } from "../../common/constants.js";
import { batches } from "../batches/schema.js";
import { users } from "../auth/schema.js";

export const batchApprovals = pgTable(
  "batch_approvals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id),
    stage: text("stage").$type<BatchStatus>().notNull(),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => users.id),
    decision: text("decision").$type<ApprovalDecision>().notNull(),
    reason: text("reason"),
    actedAsDelegateFor: uuid("acted_as_delegate_for"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("batch_approvals_batch_stage_actor").on(
      table.batchId,
      table.stage,
      table.actorId,
    ),
  ],
);

export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").defaultRandom().primaryKey(),
  actorId: uuid("actor_id").notNull(),
  action: text("action").notNull(),
  entityId: text("entity_id").notNull(),
  ruleVersionId: uuid("rule_version_id"),
  metadataJsonb: jsonb("metadata_jsonb").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type BatchApprovalRow = typeof batchApprovals.$inferSelect;
export type AuditLogRow = typeof auditLogs.$inferSelect;
