import { sql } from "drizzle-orm";
import {
  bigserial,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { CertificateStatus } from "../../common/constants.js";

export const certificates = pgTable(
  "certificates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    certificateNumber: text("certificate_number").notNull().unique(),
    batchId: uuid("batch_id").notNull(),
    candidateId: text("candidate_id").notNull(),
    courseId: text("course_id").notNull(),
    candidateName: text("candidate_name").notNull(),
    candidatePhone: text("candidate_phone").notNull(),
    courseName: text("course_name").notNull(),
    status: text("status").$type<CertificateStatus>().notNull(),
    replacedByNumber: text("replaced_by_number"),
    aggregateVersion: integer("aggregate_version").notNull().default(1),
    pdfPath: text("pdf_path").notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex("certificates_candidate_course_valid_uidx")
      .on(table.candidateId, table.courseId)
      .where(sql`${table.status} = 'VALID'`),
  ],
);

export const certificateEvents = pgTable("certificate_events", {
  seq: bigserial("seq", { mode: "bigint" }).primaryKey(),
  eventId: text("event_id").notNull().unique(),
  certificateNumber: text("certificate_number").notNull(),
  eventType: text("event_type").notNull(),
  aggregateVersion: integer("aggregate_version").notNull(),
  payloadJsonb: jsonb("payload_jsonb").$type<Record<string, unknown>>().notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
});

export const correctionIntents = pgTable("correction_intents", {
  correctionId: uuid("correction_id").primaryKey(),
  certificateId: uuid("certificate_id").notNull(),
  newCandidateName: text("new_candidate_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type CertificateRow = typeof certificates.$inferSelect;
export type CertificateEventRow = typeof certificateEvents.$inferSelect;
export type CorrectionIntentRow = typeof correctionIntents.$inferSelect;
