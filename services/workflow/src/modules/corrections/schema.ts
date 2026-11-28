import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { CorrectionStatus } from "../../common/constants.js";
import { users } from "../auth/schema.js";

export const corrections = pgTable("corrections", {
  id: uuid("id").defaultRandom().primaryKey(),
  candidateUserId: uuid("candidate_user_id")
    .notNull()
    .references(() => users.id),
  certNo: text("cert_no").notNull(),
  certificateId: uuid("certificate_id").notNull(),
  correctedName: text("corrected_name").notNull(),
  reason: text("reason").notNull(),
  status: text("status").$type<CorrectionStatus>().notNull().default("PENDING"),
  decidedBy: uuid("decided_by"),
  decisionReason: text("decision_reason"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
});

export const certificateCancellations = pgTable("certificate_cancellations", {
  id: uuid("id").defaultRandom().primaryKey(),
  certNo: text("cert_no").notNull(),
  certificateId: uuid("certificate_id").notNull(),
  reason: text("reason").notNull(),
  requestedBy: uuid("requested_by")
    .notNull()
    .references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type CorrectionRow = typeof corrections.$inferSelect;
export type CertificateCancellationRow =
  typeof certificateCancellations.$inferSelect;
