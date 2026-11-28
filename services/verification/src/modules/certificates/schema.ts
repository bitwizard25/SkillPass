import {
  integer,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const verifiedCertificates = pgTable("verified_certificates", {
  certificateNumber: text("certificate_number").primaryKey(),
  candidateName: text("candidate_name").notNull(),
  courseName: text("course_name").notNull(),
  status: text("status").notNull(),
  replacedByNumber: text("replaced_by_number"),
  aggregateVersion: integer("aggregate_version").notNull(),
  issuedAt: timestamp("issued_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type VerifiedCertificate = typeof verifiedCertificates.$inferSelect;
export type NewVerifiedCertificate = typeof verifiedCertificates.$inferInsert;
