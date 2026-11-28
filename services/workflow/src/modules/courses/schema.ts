import {
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export type CourseRules = {
  minAttendancePct: number;
  minMarksPct: number;
  requiresPractical: boolean;
  minPracticalMarks: number;
};

export const courses = pgTable("courses", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const courseRuleVersions = pgTable(
  "course_rule_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id),
    version: integer("version").notNull(),
    rulesJsonb: jsonb("rules_jsonb").$type<CourseRules>().notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [unique("course_rule_versions_course_version").on(table.courseId, table.version)],
);

export type CourseRow = typeof courses.$inferSelect;
export type CourseRuleVersionRow = typeof courseRuleVersions.$inferSelect;
