import {
  boolean,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { BatchStatus } from "../../common/constants.js";
import { courseRuleVersions, courses } from "../courses/schema.js";

export const batches = pgTable("batches", {
  id: uuid("id").defaultRandom().primaryKey(),
  courseId: uuid("course_id")
    .notNull()
    .references(() => courses.id),
  centreId: text("centre_id").notNull(),
  districtId: text("district_id").notNull(),
  ruleVersionId: uuid("rule_version_id").references(() => courseRuleVersions.id),
  status: text("status").$type<BatchStatus>().notNull().default("DRAFT"),
  candidateCount: integer("candidate_count").notNull().default(0),
  version: integer("version").notNull().default(1),
  assignedTo: uuid("assigned_to"),
  slaDeadlineAt: timestamp("sla_deadline_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const batchCandidates = pgTable("batch_candidates", {
  id: uuid("id").defaultRandom().primaryKey(),
  batchId: uuid("batch_id")
    .notNull()
    .references(() => batches.id),
  name: text("name").notNull(),
  phone: text("phone").notNull(),
  attendancePct: numeric("attendance_pct", { precision: 5, scale: 2 }).notNull(),
  marksPct: numeric("marks_pct", { precision: 5, scale: 2 }).notNull(),
  practicalMarks: numeric("practical_marks", { precision: 5, scale: 2 }),
  qualifies: boolean("qualifies").notNull(),
  evaluationReason: text("evaluation_reason").notNull(),
  overrideBy: uuid("override_by"),
  overrideReason: text("override_reason"),
});

export type BatchRow = typeof batches.$inferSelect;
export type BatchCandidateRow = typeof batchCandidates.$inferSelect;
