import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import {
  CENTRE_1,
  CENTRE_2,
  DISTRICT_1,
  SEED_PASSWORD,
} from "./common/config.js";
import { closeDb, getDb } from "./common/db.js";
import { users } from "./modules/auth/schema.js";
import {
  courseRuleVersions,
  courses,
  type CourseRules,
} from "./modules/courses/schema.js";

const DEFAULT_RULES: CourseRules = {
  minAttendancePct: 75,
  minMarksPct: 40,
  requiresPractical: true,
  minPracticalMarks: 40,
};

async function main(): Promise<void> {
  const db = getDb();
  const passwordHash = await bcrypt.hash(SEED_PASSWORD, 10);

  const seedUsers = [
    {
      email: "centre.a@skillpass.local",
      name: "Centre A Admin",
      role: "TRAINING_CENTRE" as const,
      districtId: DISTRICT_1,
      centreId: CENTRE_1,
    },
    {
      email: "centre.b@skillpass.local",
      name: "Centre B Admin",
      role: "TRAINING_CENTRE" as const,
      districtId: DISTRICT_1,
      centreId: CENTRE_2,
    },
    {
      email: "district1.officer1@skillpass.local",
      name: "District Officer 1",
      role: "DISTRICT_OFFICER" as const,
      districtId: DISTRICT_1,
      centreId: null,
    },
    {
      email: "district1.officer2@skillpass.local",
      name: "District Officer 2",
      role: "DISTRICT_OFFICER" as const,
      districtId: DISTRICT_1,
      centreId: null,
    },
    {
      email: "district1.officer3@skillpass.local",
      name: "District Officer 3",
      role: "DISTRICT_OFFICER" as const,
      districtId: DISTRICT_1,
      centreId: null,
    },
    {
      email: "quality@skillpass.local",
      name: "Quality Reviewer",
      role: "QUALITY_REVIEWER" as const,
      districtId: null,
      centreId: null,
    },
    {
      email: "state@skillpass.local",
      name: "State Officer",
      role: "STATE_OFFICER" as const,
      districtId: null,
      centreId: null,
    },
    {
      email: "candidate1@skillpass.local",
      name: "Candidate One",
      role: "CANDIDATE" as const,
      districtId: DISTRICT_1,
      centreId: CENTRE_1,
    },
    {
      email: "candidate2@skillpass.local",
      name: "Candidate Two",
      role: "CANDIDATE" as const,
      districtId: DISTRICT_1,
      centreId: CENTRE_1,
    },
    {
      email: "demo_user_training_centre@example.com",
      name: "Demo Training Centre",
      role: "TRAINING_CENTRE" as const,
      districtId: DISTRICT_1,
      centreId: CENTRE_1,
    },
    {
      email: "demo_user_district_officer@example.com",
      name: "Demo District Officer",
      role: "DISTRICT_OFFICER" as const,
      districtId: DISTRICT_1,
      centreId: null,
    },
    {
      email: "demo_user_quality_reviewer@example.com",
      name: "Demo Quality Reviewer",
      role: "QUALITY_REVIEWER" as const,
      districtId: null,
      centreId: null,
    },
    {
      email: "demo_user_state_officer@example.com",
      name: "Demo State Officer",
      role: "STATE_OFFICER" as const,
      districtId: null,
      centreId: null,
    },
    {
      email: "demo_user_candidate@example.com",
      name: "Demo Candidate",
      role: "CANDIDATE" as const,
      districtId: DISTRICT_1,
      centreId: CENTRE_1,
    },
  ];

  const userIds: Record<string, string> = {};
  for (const u of seedUsers) {
    const existing = await db
      .select()
      .from(users)
      .where(eq(users.email, u.email))
      .limit(1);
    if (existing[0]) {
      userIds[u.email] = existing[0].id;
      continue;
    }
    const [row] = await db
      .insert(users)
      .values({ ...u, passwordHash })
      .returning();
    userIds[u.email] = row!.id;
  }

  const stateOfficerId = userIds["state@skillpass.local"]!;
  const courseDefs = [
    { code: "ELEC-101", name: "Electrician Level 1" },
    { code: "PLUMB-101", name: "Plumbing Level 1" },
    { code: "WELD-101", name: "Welding Level 1" },
    { code: "HVAC-101", name: "HVAC Level 1" },
    { code: "IT-101", name: "IT Support Level 1" },
  ];

  for (const course of courseDefs) {
    const existing = await db
      .select()
      .from(courses)
      .where(eq(courses.code, course.code))
      .limit(1);
    let courseId = existing[0]?.id;
    if (!courseId) {
      const [created] = await db.insert(courses).values(course).returning();
      courseId = created!.id;
    }
    const versions = await db
      .select()
      .from(courseRuleVersions)
      .where(eq(courseRuleVersions.courseId, courseId));
    if (versions.length === 0) {
      await db.insert(courseRuleVersions).values({
        courseId,
        version: 1,
        rulesJsonb: DEFAULT_RULES,
        createdBy: stateOfficerId,
      });
    }
  }

  console.log("workflow seed complete");
  console.log(`password for all seeded users: ${SEED_PASSWORD}`);
  await closeDb();
}

main().catch(async (err: unknown) => {
  console.error(err);
  await closeDb();
  process.exit(1);
});
