import {
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { JobStatus } from "../../common/constants.js";

export const issuanceJobs = pgTable(
  "issuance_jobs",
  {
    batchId: uuid("batch_id").notNull(),
    candidateId: text("candidate_id").notNull(),
    courseId: text("course_id").notNull(),
    candidateName: text("candidate_name").notNull(),
    candidatePhone: text("candidate_phone").notNull(),
    courseName: text("course_name").notNull(),
    status: text("status").$type<JobStatus>().notNull().default("PENDING"),
    error: text("error"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.batchId, table.candidateId] })],
);

export type IssuanceJobRow = typeof issuanceJobs.$inferSelect;
