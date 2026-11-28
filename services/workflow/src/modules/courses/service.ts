import { NotFoundError, ValidationError } from "@skillpass/contracts";
import type { CoursesRepository } from "./repository.js";
import type { CourseRules, CourseRuleVersionRow } from "./schema.js";

export type CourseListItem = {
  id: string;
  code: string;
  name: string;
  rules: CourseRules | null;
};

export class CoursesService {
  constructor(private readonly repo: CoursesRepository) {}

  async listCourses(): Promise<CourseListItem[]> {
    const rows = await this.repo.listCourses();
    const items: CourseListItem[] = [];
    for (const course of rows) {
      const latest = await this.repo.findLatestRuleVersion(course.id);
      items.push({
        id: course.id,
        code: course.code,
        name: course.name,
        rules: latest?.rulesJsonb ?? null,
      });
    }
    return items;
  }

  async createRuleVersion(
    courseId: string,
    rules: CourseRules,
    createdBy: string,
  ): Promise<CourseRuleVersionRow> {
    validateRules(rules);
    const course = await this.repo.findCourseById(courseId);
    if (!course) throw new NotFoundError("Course not found");

    const latest = await this.repo.findLatestRuleVersion(courseId);
    const nextVersion = (latest?.version ?? 0) + 1;
    return this.repo.insertRuleVersion({
      courseId,
      version: nextVersion,
      rulesJsonb: rules,
      createdBy,
    });
  }

  async getLatestRuleVersion(courseId: string): Promise<CourseRuleVersionRow> {
    const latest = await this.repo.findLatestRuleVersion(courseId);
    if (!latest) throw new NotFoundError("No rule version for course");
    return latest;
  }
}

function validateRules(rules: CourseRules): void {
  const pctFields = [
    rules.minAttendancePct,
    rules.minMarksPct,
    rules.minPracticalMarks,
  ];
  for (const value of pctFields) {
    if (value < 0 || value > 100) {
      throw new ValidationError("Rule percentages must be between 0 and 100");
    }
  }
}
