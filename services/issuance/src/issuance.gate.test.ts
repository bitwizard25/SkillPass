import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { ConflictError } from "@skillpass/contracts";
import { eq } from "drizzle-orm";
import { createIssuanceApp } from "./app.js";
import { closeDb, getDb, getSql } from "./common/db.js";
import { signDownloadToken } from "./common/download-auth.js";
import {
  certificateEvents,
  certificates,
  issuanceJobs,
  outboxEvents,
} from "./common/schema.js";
import { CERTIFICATE_STATUS, JOB_STATUS } from "./common/constants.js";
import { ensureCertStorageDir } from "./common/pdf.js";

describe("issuance GATE", () => {
  const { app, services, repos } = createIssuanceApp();
  const db = getDb();

  beforeAll(async () => {
    await ensureCertStorageDir();
    await getSql()`SELECT 1`;
  });

  beforeEach(async () => {
    await wipeTables();
  });

  afterAll(async () => {
    await closeDb();
  });

  it("Moment #5: crash at 35/75 resumes cleanly to 75/75 with 0 gaps/duplicates", async () => {
    const batchId = randomUUID();
    const courseId = randomUUID();
    const candidates = Array.from({ length: 75 }, (_, i) => ({
      candidateId: `cand-${String(i + 1).padStart(3, "0")}`,
      courseId,
      candidateName: `Candidate ${i + 1}`,
      candidatePhone: `9000000${String(i).padStart(3, "0")}`,
      courseName: "NSDC Welding",
    }));

    await services.issuance.enqueueCandidates(batchId, candidates);

    await expect(
      services.issuance.processPendingJobs({ batchId, failAfter: 35 }),
    ).rejects.toThrow(/Simulated crash after 35/);

    expect(await services.issuance.countCompleted(batchId)).toBe(35);
    expect(await repos.certificates.countCertificates()).toBe(35);
    expect(await repos.certificates.countEvents()).toBe(35);

    const resume = await services.issuance.processPendingJobs({ batchId });
    expect(resume.processed).toBe(40);

    expect(await services.issuance.countCompleted(batchId)).toBe(75);
    expect(await repos.certificates.countCertificates()).toBe(75);
    expect(await repos.certificates.countEvents()).toBe(75);

    const pending = await repos.jobs.listPendingByBatch(batchId);
    expect(pending).toHaveLength(0);

    const allCerts = await db.select().from(certificates);
    const numbers = allCerts.map((c) => c.certificateNumber);
    expect(new Set(numbers).size).toBe(75);
    expect(allCerts.every((c) => c.status === CERTIFICATE_STATUS.VALID)).toBe(
      true,
    );

    const jobs = await db
      .select()
      .from(issuanceJobs)
      .where(eq(issuanceJobs.batchId, batchId));
    expect(jobs).toHaveLength(75);
    expect(jobs.every((j) => j.status === JOB_STATUS.COMPLETED)).toBe(true);

    const eventTypes = await db.select().from(certificateEvents);
    expect(eventTypes.every((e) => e.eventType === "certificate.issued")).toBe(
      true,
    );
  });

  it("Invariant #2: partial unique index blocks second VALID cert for same candidate+course", async () => {
    const batchId = randomUUID();
    const courseId = randomUUID();
    const candidateId = "cand-dup-001";

    await services.issuance.enqueueCandidates(batchId, [
      {
        candidateId,
        courseId,
        candidateName: "Dup Candidate",
        candidatePhone: "9111111111",
        courseName: "Electrician",
      },
    ]);
    await services.issuance.processPendingJobs({ batchId });

    await expect(
      services.certificates.issueDuplicateForInvariant(candidateId, courseId),
    ).rejects.toBeInstanceOf(ConflictError);

    const valids = await db
      .select()
      .from(certificates)
      .where(eq(certificates.status, CERTIFICATE_STATUS.VALID));
    expect(valids).toHaveLength(1);

    const indexCheck = await getSql()`
      SELECT indexdef
      FROM pg_indexes
      WHERE tablename = 'certificates'
        AND indexname = 'certificates_candidate_course_valid_uidx'
    `;
    expect(indexCheck.length).toBe(1);
    expect(String(indexCheck[0]?.indexdef ?? "")).toMatch(/WHERE.*VALID/i);
  });

  it("Moment #8: replacement chain old REPLACED, new VALID, events present", async () => {
    const batchId = randomUUID();
    const courseId = randomUUID();
    const candidateId = "cand-fix-001";

    await services.issuance.enqueueCandidates(batchId, [
      {
        candidateId,
        courseId,
        candidateName: "Old Name",
        candidatePhone: "9222222222",
        courseName: "Plumbing",
      },
    ]);
    await services.issuance.processPendingJobs({ batchId });

    const [oldCert] = await db.select().from(certificates);
    expect(oldCert).toBeTruthy();
    expect(oldCert!.status).toBe(CERTIFICATE_STATUS.VALID);

    const correctionId = randomUUID();
    await services.certificates.stageCorrection({
      correctionId,
      certificateId: oldCert!.id,
      newCandidateName: "Corrected Name",
    });

    const result = await services.certificates.replaceFromCorrection({
      certificateId: oldCert!.id,
      correctionId,
      approvedBy: "officer-1",
    });

    expect(result.oldCert.status).toBe(CERTIFICATE_STATUS.REPLACED);
    expect(result.oldCert.replacedByNumber).toBe(
      result.newCert.certificateNumber,
    );
    expect(result.newCert.status).toBe(CERTIFICATE_STATUS.VALID);
    expect(result.newCert.candidateName).toBe("Corrected Name");
    expect(result.newCert.candidateId).toBe(candidateId);
    expect(result.newCert.courseId).toBe(courseId);

    const valids = await db
      .select()
      .from(certificates)
      .where(eq(certificates.status, CERTIFICATE_STATUS.VALID));
    expect(valids).toHaveLength(1);
    expect(valids[0]!.id).toBe(result.newCert.id);

    const events = await db.select().from(certificateEvents);
    const types = events.map((e) => e.eventType);
    expect(types).toContain("certificate.replaced");
    expect(types.filter((t) => t === "certificate.issued").length).toBe(2);

    const outbox = await db.select().from(outboxEvents);
    expect(outbox.some((o) => o.eventType === "certificate.replaced")).toBe(
      true,
    );
    expect(
      outbox.filter((o) => o.eventType === "certificate.issued").length,
    ).toBe(2);
  });

  it("Invariant #6: unauthorized download blocked with 403", async () => {
    const batchId = randomUUID();
    const courseId = randomUUID();
    const candidateId = "cand-dl-001";

    await services.issuance.enqueueCandidates(batchId, [
      {
        candidateId,
        courseId,
        candidateName: "Download Me",
        candidatePhone: "9333333333",
        courseName: "Carpentry",
      },
    ]);
    await services.issuance.processPendingJobs({ batchId });
    const [cert] = await db.select().from(certificates);
    expect(cert).toBeTruthy();

    const unauthorized = await request(app).get(
      `/api/v1/certificates/${cert!.certificateNumber}/download`,
    );
    expect(unauthorized.status).toBe(403);
    expect(unauthorized.body.error).toBe("FORBIDDEN");

    const badToken = await request(app)
      .get(`/api/v1/certificates/${cert!.certificateNumber}/download`)
      .query({
        token: "deadbeef",
        exp: String(Math.floor(Date.now() / 1000) + 60),
      });
    expect(badToken.status).toBe(403);

    const { token, exp } = signDownloadToken(cert!.certificateNumber);
    const ok = await request(app)
      .get(`/api/v1/certificates/${cert!.certificateNumber}/download`)
      .query({ token, exp: String(exp) });
    expect(ok.status).toBe(200);
    expect(ok.headers["content-type"]).toMatch(/pdf/);
  });

  it("AUDIT: certificate_events repository has append-only insert path", async () => {
    const methods = Object.getOwnPropertyNames(
      Object.getPrototypeOf(repos.certificates),
    );
    expect(methods).toContain("appendEvent");
    expect(methods).not.toContain("updateEvent");
    expect(methods).not.toContain("deleteEvent");
    expect(methods).not.toContain("updateCertificateEvent");
    expect(methods).not.toContain("deleteCertificateEvent");
  });

  it("batch.approved consumer handler marks failed jobs pending", async () => {
    const batchId = randomUUID();
    await services.issuance.enqueueCandidates(batchId, [
      {
        candidateId: "cand-ba-001",
        courseId: randomUUID(),
        candidateName: "Batch Approved",
        candidatePhone: "9444444444",
        courseName: "Welding",
      },
    ]);
    await db
      .update(issuanceJobs)
      .set({ status: JOB_STATUS.FAILED, error: "boom" })
      .where(eq(issuanceJobs.batchId, batchId));

    await services.issuance.onBatchApproved(batchId);

    const jobs = await repos.jobs.listPendingByBatch(batchId);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.status).toBe(JOB_STATUS.PENDING);
  });
});

async function wipeTables(): Promise<void> {
  const sqlClient = getSql();
  await sqlClient`
    TRUNCATE TABLE certificate_events, certificates, issuance_jobs, correction_intents, outbox_events, processed_events RESTART IDENTITY CASCADE
  `;
}
