import { and, asc, desc, eq } from "drizzle-orm";
import type { WorkflowDb } from "../../common/db.js";
import {
  courseRuleVersions,
  courses,
  type CourseRules,
  type CourseRow,
  type CourseRuleVersionRow,
} from "./schema.js";

type Tx = Parameters<Parameters<WorkflowDb["transaction"]>[0]>[0];
type DbOrTx = WorkflowDb | Tx;

export class CoursesRepository {
  constructor(private readonly db: WorkflowDb) {}

  async insertCourse(
    values: { code: string; name: string },
    db: DbOrTx = this.db,
  ): Promise<CourseRow> {
    const [row] = await db.insert(courses).values(values).returning();
    if (!row) throw new Error("failed to insert course");
    return row;
  }

  async findCourseById(
    courseId: string,
    db: DbOrTx = this.db,
  ): Promise<CourseRow | undefined> {
    const [row] = await db
      .select()
      .from(courses)
      .where(eq(courses.id, courseId))
      .limit(1);
    return row;
  }

  async listCourses(): Promise<CourseRow[]> {
    return this.db.select().from(courses).orderBy(asc(courses.code));
  }

  async findCourseByCode(code: string): Promise<CourseRow | undefined> {
    const [row] = await this.db
      .select()
      .from(courses)
      .where(eq(courses.code, code))
      .limit(1);
    return row;
  }

  async insertRuleVersion(
    values: {
      courseId: string;
      version: number;
      rulesJsonb: CourseRules;
      createdBy: string;
    },
    db: DbOrTx = this.db,
  ): Promise<CourseRuleVersionRow> {
    const [row] = await db.insert(courseRuleVersions).values(values).returning();
    if (!row) throw new Error("failed to insert rule version");
    return row;
  }

  async findLatestRuleVersion(
    courseId: string,
    db: DbOrTx = this.db,
  ): Promise<CourseRuleVersionRow | undefined> {
    const [row] = await db
      .select()
      .from(courseRuleVersions)
      .where(eq(courseRuleVersions.courseId, courseId))
      .orderBy(desc(courseRuleVersions.version))
      .limit(1);
    return row;
  }

  async findRuleVersionById(
    id: string,
    db: DbOrTx = this.db,
  ): Promise<CourseRuleVersionRow | undefined> {
    const [row] = await db
      .select()
      .from(courseRuleVersions)
      .where(eq(courseRuleVersions.id, id))
      .limit(1);
    return row;
  }

  async findRuleVersion(
    courseId: string,
    version: number,
  ): Promise<CourseRuleVersionRow | undefined> {
    const [row] = await this.db
      .select()
      .from(courseRuleVersions)
      .where(
        and(
          eq(courseRuleVersions.courseId, courseId),
          eq(courseRuleVersions.version, version),
        ),
      )
      .limit(1);
    return row;
  }
}
