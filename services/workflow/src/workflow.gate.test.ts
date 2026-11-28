import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EVENT_TYPES, ForbiddenError } from "@skillpass/contracts";
import { createWorkflowApp } from "./app.js";
import { CENTRE_1, DISTRICT_1, SEED_PASSWORD } from "./common/config.js";
import { closeDb, getDb } from "./common/db.js";
import { outboxEvents } from "./common/schema.js";
import { users } from "./modules/auth/schema.js";
import { batchApprovals } from "./modules/approvals/schema.js";
import { batchCandidates, batches } from "./modules/batches/schema.js";
import {
  courseRuleVersions,
  courses,
} from "./modules/courses/schema.js";
import { officerDelegations } from "./modules/delegations/schema.js";

describe("workflow GATE", () => {
  const { services, repos } = createWorkflowApp();
  const db = getDb();

  let centreUser: typeof users.$inferSelect;
  let officer1: typeof users.$inferSelect;
  let officer2: typeof users.$inferSelect;
  let delegateUser: typeof users.$inferSelect;
  let courseId: string;
  let v1RuleId: string;

  beforeAll(async () => {
    await wipeTransientTables();

    const seededUsers = await db.select().from(users);
    const byEmail = Object.fromEntries(seededUsers.map((u) => [u.email, u]));

    centreUser = requireUser(byEmail, "centre.a@skillpass.local");
    officer1 = requireUser(byEmail, "district1.officer1@skillpass.local");
    officer2 = requireUser(byEmail, "district1.officer2@skillpass.local");
    delegateUser = requireUser(byEmail, "district1.officer3@skillpass.local");

    const [course] = await db.select().from(courses).limit(1);
    if (!course) throw new Error("Run seed before tests — no courses found");
    courseId = course.id;

    const [v1] = await db
      .select()
      .from(courseRuleVersions)
      .where(eq(courseRuleVersions.courseId, courseId))
      .orderBy(asc(courseRuleVersions.version))
      .limit(1);
    if (!v1) throw new Error("Run seed before tests — no rule versions");
    v1RuleId = v1.id;
  });

  afterAll(async () => {
    await closeDb();
  });

  it("login returns JWT claims", async () => {
    const result = await services.auth.login(
      "centre.a@skillpass.local",
      SEED_PASSWORD,
    );
    expect(result.token).toBeTruthy();
    expect(result.user.role).toBe("TRAINING_CENTRE");
    expect(result.user.centreId).toBe(CENTRE_1);
    expect(result.user.districtId).toBe(DISTRICT_1);
  });

  it("course rule immutability: creating v2 leaves v1 unchanged", async () => {
    const [isolatedCourse] = await db
      .insert(courses)
      .values({
        code: `IMMUT-${randomUUID().slice(0, 8)}`,
        name: "Immutability Gate Course",
      })
      .returning();
    if (!isolatedCourse) throw new Error("failed to create isolated course");

    const v1Rules = {
      minAttendancePct: 75,
      minMarksPct: 40,
      requiresPractical: true,
      minPracticalMarks: 40,
    };
    const [v1] = await db
      .insert(courseRuleVersions)
      .values({
        courseId: isolatedCourse.id,
        version: 1,
        rulesJsonb: v1Rules,
        createdBy: centreUser.id,
      })
      .returning();
    if (!v1) throw new Error("failed to insert v1 rule");
    const v1RulesSnapshot = structuredClone(v1.rulesJsonb);

    const v2 = await services.courses.createRuleVersion(
      isolatedCourse.id,
      {
        minAttendancePct: 80,
        minMarksPct: 50,
        requiresPractical: true,
        minPracticalMarks: 45,
      },
      centreUser.id,
    );

    expect(v2.version).toBe(2);
    expect(v2.id).not.toBe(v1.id);

    const after = await db
      .select()
      .from(courseRuleVersions)
      .where(eq(courseRuleVersions.id, v1.id));
    expect(after[0]!.rulesJsonb).toEqual(v1RulesSnapshot);
    expect(after[0]!.version).toBe(1);
  });

  it("Moment #1: bad CSV => zero partial writes", async () => {
    const actor = toAuthUser(centreUser);
    const batch = await services.batches.createDraftBatch(actor, { courseId });

    const badCsv = Buffer.from(
      "name,phone,attendance_pct,marks_pct,practical_marks\n" +
        "Alice,999,90,80,70\n" +
        ",9876543210,90,80,70\n",
    );

    await expect(
      services.batches.uploadCandidates(actor, batch.id, {
        buffer: badCsv,
        originalname: "bad.csv",
      }),
    ).rejects.toMatchObject({ statusCode: 422 });

    const candidateCount = await repos.batches.countCandidates(batch.id);
    expect(candidateCount).toBe(0);
    const reloaded = await repos.batches.findById(batch.id);
    expect(reloaded?.ruleVersionId).toBeNull();
    expect(reloaded?.candidateCount).toBe(0);
    expect(reloaded?.status).toBe("DRAFT");
  });

  it("Moment #2: upload pins latest rule_version_id (v2 not stale v1)", async () => {
    const actor = toAuthUser(centreUser);
    let latest = await services.courses.getLatestRuleVersion(courseId);
    if (latest.version < 2 || latest.id === v1RuleId) {
      latest = await services.courses.createRuleVersion(
        courseId,
        {
          minAttendancePct: 80,
          minMarksPct: 50,
          requiresPractical: true,
          minPracticalMarks: 45,
        },
        centreUser.id,
      );
    }
    expect(latest.version).toBeGreaterThanOrEqual(2);
    expect(latest.id).not.toBe(v1RuleId);

    const batch = await services.batches.createDraftBatch(actor, { courseId });
    const goodCsv = Buffer.from(
      "name,phone,attendance_pct,marks_pct,practical_marks\n" +
        "Alice,9876543210,90,80,70\n" +
        "Bob,9876543211,88,77,66\n",
    );

    const result = await services.batches.uploadCandidates(actor, batch.id, {
      buffer: goodCsv,
      originalname: "good.csv",
    });

    expect(result.batch.ruleVersionId).toBe(latest.id);
    expect(result.batch.ruleVersionId).not.toBe(v1RuleId);
    expect(result.candidateCount).toBe(2);
  });

  it("Moment #3: concurrent dual-approve transitions stage once; both approvals recorded", async () => {
    const actor = toAuthUser(centreUser);
    const batch = await services.batches.createDraftBatch(actor, { courseId });
    await services.batches.uploadCandidates(actor, batch.id, {
      buffer: Buffer.from(
        "name,phone,attendance_pct,marks_pct,practical_marks\n" +
          "Cara,9876543220,90,80,70\n",
      ),
      originalname: "one.csv",
    });

    const submitted = await services.approvals.submitBatch(actor, batch.id);
    expect(submitted.status).toBe("DISTRICT_REVIEW");
    const versionAtReview = submitted.version;

    const results = await Promise.all([
      services.approvals.recordDecision(toAuthUser(officer1), {
        batchId: batch.id,
        decision: "approve",
        reason: "o1",
      }),
      services.approvals.recordDecision(toAuthUser(officer2), {
        batchId: batch.id,
        decision: "approve",
        reason: "o2",
      }),
    ]);

    const transitionCount = results.filter((r) => r.transitioned).length;
    expect(transitionCount).toBe(1);

    const finalBatch = await repos.batches.findById(batch.id);
    expect(finalBatch?.status).toBe("STATE_REVIEW");
    expect(finalBatch!.version).toBeGreaterThan(versionAtReview);

    const approvals = await repos.approvals.listApprovals(batch.id);
    const districtApproves = approvals.filter(
      (a) => a.stage === "DISTRICT_REVIEW" && a.decision === "approve",
    );
    expect(districtApproves).toHaveLength(2);

    const decisionEvents = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.aggregateId, batch.id));
    expect(
      decisionEvents.some(
        (e) => e.eventType === EVENT_TYPES.BATCH_DECISION_RECORDED,
      ),
    ).toBe(true);
  });

  it("Invariant #3: expired delegation returns 403 with zero DB writes", async () => {
    const actor = toAuthUser(centreUser);
    const batch = await services.batches.createDraftBatch(actor, { courseId });
    await services.batches.uploadCandidates(actor, batch.id, {
      buffer: Buffer.from(
        "name,phone,attendance_pct,marks_pct,practical_marks\n" +
          "Dan,9876543230,90,80,70\n",
      ),
      originalname: "dan.csv",
    });
    await services.approvals.submitBatch(actor, batch.id);

    await db.insert(officerDelegations).values({
      delegatorId: officer1.id,
      delegateId: delegateUser.id,
      districtId: DISTRICT_1,
      startsAt: new Date(Date.now() - 60_000),
      expiresAt: new Date(Date.now() - 1_000),
      revokedAt: null,
    });

    const approvalsBefore = await repos.approvals.listApprovals(batch.id);
    const outboxBefore = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.aggregateId, batch.id));
    const versionBefore = (await repos.batches.findById(batch.id))!.version;

    await expect(
      services.approvals.recordDecision(toAuthUser(delegateUser), {
        batchId: batch.id,
        decision: "approve",
        actAsDelegatorId: officer1.id,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const approvalsAfter = await repos.approvals.listApprovals(batch.id);
    const outboxAfter = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.aggregateId, batch.id));
    const versionAfter = (await repos.batches.findById(batch.id))!.version;

    expect(approvalsAfter).toHaveLength(approvalsBefore.length);
    expect(outboxAfter).toHaveLength(outboxBefore.length);
    expect(versionAfter).toBe(versionBefore);
  });

  it("Moment #9: SLA escalation writes batch.escalated to outbox", async () => {
    const actor = toAuthUser(centreUser);
    const batch = await services.batches.createDraftBatch(actor, { courseId });
    await services.batches.uploadCandidates(actor, batch.id, {
      buffer: Buffer.from(
        "name,phone,attendance_pct,marks_pct,practical_marks\n" +
          "Eve,9876543240,90,80,70\n",
      ),
      originalname: "eve.csv",
    });
    const submitted = await services.approvals.submitBatch(actor, batch.id);

    await repos.batches.updateBatch(batch.id, {
      slaDeadlineAt: new Date(Date.now() - 5_000),
      assignedTo: null,
      status: submitted.status,
    });

    const handled = await services.approvals.runSlaWatchdogOnce(new Date());
    expect(handled).toBeGreaterThanOrEqual(1);

    const reloaded = await repos.batches.findById(batch.id);
    expect(reloaded?.status).toBe("STATE_REVIEW");

    const escalated = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.aggregateId, batch.id));
    const escalateEvent = escalated.find(
      (e) => e.eventType === EVENT_TYPES.BATCH_ESCALATED,
    );
    expect(escalateEvent).toBeTruthy();
    expect(escalateEvent!.envelope.eventType).toBe(EVENT_TYPES.BATCH_ESCALATED);
  });

  it("Invariant #7: decision outbox written in same path as state change", async () => {
    const actor = toAuthUser(centreUser);
    const batch = await services.batches.createDraftBatch(actor, { courseId });
    await services.batches.uploadCandidates(actor, batch.id, {
      buffer: Buffer.from(
        "name,phone,attendance_pct,marks_pct,practical_marks\n" +
          "Finn,9876543250,90,80,70\n",
      ),
      originalname: "finn.csv",
    });
    const submitted = await services.approvals.submitBatch(actor, batch.id);

    const submittedEvents = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.aggregateId, batch.id));
    expect(
      submittedEvents.some((e) => e.eventType === EVENT_TYPES.BATCH_SUBMITTED),
    ).toBe(true);
    expect(submitted.status).toBe("DISTRICT_REVIEW");
    expect(submitted.version).toBeGreaterThan(1);
  });
});

function requireUser(
  byEmail: Record<string, typeof users.$inferSelect | undefined>,
  email: string,
) {
  const user = byEmail[email];
  if (!user) throw new Error(`Missing seeded user ${email} — run seed`);
  return user;
}

function toAuthUser(user: typeof users.$inferSelect) {
  return {
    id: user.id,
    sub: user.id,
    email: user.email,
    role: user.role,
    districtId: user.districtId,
    centreId: user.centreId,
    name: user.name,
  };
}

async function wipeTransientTables(): Promise<void> {
  const db = getDb();
  // Order respects FKs; keep seeded users/courses/rules.
  await db.delete(batchApprovals);
  await db.delete(batchCandidates);
  await db.delete(batches);
  await db.delete(officerDelegations);
  await db.delete(outboxEvents);
}
