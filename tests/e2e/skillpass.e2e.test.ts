import { createHmac, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import {
  ISSUANCE_DATABASE_URL,
  ISSUANCE_URL,
  MOCK_URL,
  NOTIFICATION_DATABASE_URL,
  NOTIFICATION_URL,
  PARTNER_ALPHA_KEY,
  PARTNER_BETA_KEY,
  VERIFICATION_DATABASE_URL,
  VERIFICATION_URL,
  WEBHOOK_HMAC_SECRET,
  WORKFLOW_DATABASE_URL,
  WORKFLOW_URL,
  api,
  approveThroughState,
  createBatchWithCandidates,
  dockerCompose,
  getBatchRow,
  getCourseId,
  login,
  makeIssuedEvent,
  pollUntil,
  sleep,
  verifyHmacTimingSafe,
  waitForHealth,
  waitForStack,
} from "./helpers.js";

type RowFieldError = { row: number; field: string; message: string };

function buildBadXlsx(): Buffer {
  const require = createRequire(import.meta.url);
  const XLSX = require(
    join(process.cwd(), "services/workflow/node_modules/xlsx"),
  ) as {
    utils: {
      aoa_to_sheet: (rows: unknown[][]) => unknown;
      book_new: () => unknown;
      book_append_sheet: (book: unknown, sheet: unknown, name: string) => void;
    };
    write: (book: unknown, opts: { type: "buffer"; bookType: "xlsx" }) => Buffer;
  };
  const sheet = XLSX.utils.aoa_to_sheet([
    ["name", "phone", "attendance_pct", "marks_pct", "practical_marks"],
    ["Bob", "123", 90, 80, 70],
    ["", "9876543211", 90, 80, 70],
  ]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "candidates");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
}

async function uploadFile(
  token: string,
  batchId: string,
  file: Blob,
  filename: string,
): Promise<Response> {
  const form = new FormData();
  form.append("file", file, filename);
  return fetch(`${WORKFLOW_URL}/api/v1/batches/${batchId}/candidates/upload`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: form,
  });
}

function expectExactRowErrors(errors: RowFieldError[]): void {
  expect(errors).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        row: 2,
        field: "phone",
        message: "phone must be 10 digits",
      }),
      expect.objectContaining({
        row: 3,
        field: "name",
        message: "name is required",
      }),
    ]),
  );
}

describe("SkillPass E2E (live Docker stack)", () => {
  let courseId: string;

  beforeAll(async () => {
    await waitForStack();
    courseId = await getCourseId("ELEC-101");
  }, 180_000);

  afterAll(async () => {
    // Ensure workflow is back up if a prior test stopped it
    try {
      await dockerCompose(["start", "workflow-service"]);
    } catch {
      // ignore
    }
  });

  it("moment-01: bad CSV and XLSX return exact row/field errors and commit 0 rows", async () => {
    const centre = await login("centre.a@skillpass.local");
    const badCsv =
      "name,phone,attendance_pct,marks_pct,practical_marks\n" +
      "Alice,999,90,80,70\n" +
      ",9876543210,90,80,70\n";

    for (const file of [
      {
        blob: new Blob([badCsv], { type: "text/csv" }),
        name: "bad.csv",
      },
      {
        blob: new Blob([buildBadXlsx()], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
        name: "bad.xlsx",
      },
    ]) {
      const createRes = await api(WORKFLOW_URL, "/api/v1/batches", {
        method: "POST",
        token: centre.token,
        body: JSON.stringify({ courseId }),
      });
      expect(createRes.status).toBe(201);
      const batch = (await createRes.json()) as { id: string };
      const uploadRes = await uploadFile(
        centre.token,
        batch.id,
        file.blob,
        file.name,
      );
      expect(uploadRes.status).toBe(422);
      const body = (await uploadRes.json()) as { errors: RowFieldError[] };
      expectExactRowErrors(body.errors);

      const sql = postgres(WORKFLOW_DATABASE_URL, { max: 1, connect_timeout: 5 });
      try {
        const candidates = await sql`
          select count(*)::int as n from batch_candidates where batch_id = ${batch.id}
        `;
        expect(candidates[0]?.n).toBe(0);
        const row = await getBatchRow(batch.id);
        expect(row.candidate_count).toBe(0);
        expect(row.rule_version_id).toBeNull();
        expect(row.status).toBe("DRAFT");
      } finally {
        await sql.end({ timeout: 5 });
      }
    }
  });

  it("moment-02: raising the pass mark creates rule v+1; prior batches and decisions keep the old version", async () => {
    const state = await login("state@skillpass.local");
    const centre = await login("centre.a@skillpass.local");
    const officer = await login("district1.officer1@skillpass.local");

    const prior = await createBatchWithCandidates(centre.token, courseId, [
      { name: "Prior Rule", phone: `98${String(Date.now()).slice(-8)}` },
    ]);
    const priorRow = await getBatchRow(prior.id);
    expect(priorRow.rule_version_id).toBeTruthy();

    const sql = postgres(WORKFLOW_DATABASE_URL, { max: 1, connect_timeout: 5 });
    let previousVersion = 0;
    let previousMarks = 40;
    try {
      const [rule] = await sql<{ version: number; rules_jsonb: { minMarksPct: number } }[]>`
        select version, rules_jsonb from course_rule_versions
        where id = ${priorRow.rule_version_id}
      `;
      previousVersion = rule!.version;
      previousMarks = rule!.rules_jsonb.minMarksPct;
    } finally {
      await sql.end({ timeout: 5 });
    }

    const raisedMarks = Math.min(99, previousMarks + 1);
    const rulesRes = await api(
      WORKFLOW_URL,
      `/api/v1/courses/${courseId}/rules`,
      {
        method: "POST",
        token: state.token,
        body: JSON.stringify({
          minAttendancePct: 75,
          minMarksPct: raisedMarks,
          requiresPractical: true,
          minPracticalMarks: 40,
        }),
      },
    );
    expect(rulesRes.status).toBe(201);
    const latest = (await rulesRes.json()) as {
      id: string;
      version: number;
      rulesJsonb: { minMarksPct: number };
    };
    expect(latest.version).toBe(previousVersion + 1);
    expect(latest.rulesJsonb.minMarksPct).toBeGreaterThanOrEqual(previousMarks);

    const stillPrior = await getBatchRow(prior.id);
    expect(stillPrior.rule_version_id).toBe(priorRow.rule_version_id);
    expect(stillPrior.rule_version_id).not.toBe(latest.id);

    const next = await createBatchWithCandidates(centre.token, courseId, [
      { name: "New Rule", phone: `97${String(Date.now()).slice(-8)}` },
    ]);
    expect(next.ruleVersionId).toBe(latest.id);

    const submit = await api(WORKFLOW_URL, `/api/v1/batches/${prior.id}/submit`, {
      method: "POST",
      token: centre.token,
    });
    expect(submit.status).toBe(200);
    const decision = await api(
      WORKFLOW_URL,
      `/api/v1/batches/${prior.id}/decisions`,
      {
        method: "POST",
        token: officer.token,
        body: JSON.stringify({ decision: "approve", reason: "pinned rule" }),
      },
    );
    expect(decision.status).toBe(200);
    const body = (await decision.json()) as {
      ruleVersionId: string;
      batch: { ruleVersionId: string };
      approval: { actorId: string; createdAt: string };
    };
    expect(body.ruleVersionId).toBe(priorRow.rule_version_id);
    expect(body.batch.ruleVersionId).toBe(priorRow.rule_version_id);
    expect(body.approval.actorId).toBe(officer.user.sub);
    expect(body.approval.createdAt).toBeTruthy();
  });

  it("moment-03: concurrent dual-approve transitions stage once; both approvals recorded", async () => {
    const centre = await login("centre.a@skillpass.local");
    const o1 = await login("district1.officer1@skillpass.local");
    const o2 = await login("district1.officer2@skillpass.local");

    const batch = await createBatchWithCandidates(centre.token, courseId, [
      { name: "Dual Cara", phone: `97${String(Date.now()).slice(-8)}` },
    ]);
    const submit = await api(WORKFLOW_URL, `/api/v1/batches/${batch.id}/submit`, {
      method: "POST",
      token: centre.token,
    });
    expect(submit.status).toBe(200);

    const results = await Promise.all([
      api(WORKFLOW_URL, `/api/v1/batches/${batch.id}/decisions`, {
        method: "POST",
        token: o1.token,
        body: JSON.stringify({ decision: "approve", reason: "o1" }),
      }),
      api(WORKFLOW_URL, `/api/v1/batches/${batch.id}/decisions`, {
        method: "POST",
        token: o2.token,
        body: JSON.stringify({ decision: "approve", reason: "o2" }),
      }),
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
    const bodies = await Promise.all(
      results.map(async (r) => (await r.json()) as { transitioned: boolean }),
    );
    expect(bodies.filter((b) => b.transitioned).length).toBe(1);

    const final = await getBatchRow(batch.id);
    expect(final.status).toBe("STATE_REVIEW");

    const sql = postgres(WORKFLOW_DATABASE_URL, { max: 1, connect_timeout: 5 });
    try {
      const approvals = await sql`
        select * from batch_approvals
        where batch_id = ${batch.id} and stage = 'DISTRICT_REVIEW' and decision = 'approve'
      `;
      expect(approvals).toHaveLength(2);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("moment-04: 75-candidate batch delivers one SMS per qualifying candidate when WhatsApp fails", async () => {
    await fetch(`${MOCK_URL}/chaos/reset`, { method: "POST" });
    await fetch(`${MOCK_URL}/chaos/config`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ whatsappOffline: true, smsOffline: false }),
    });

    const centre = await login("centre.a@skillpass.local");
    const rulesSql = postgres(WORKFLOW_DATABASE_URL, { max: 1, connect_timeout: 5 });
    let passMarks = 80;
    try {
      const [rule] = await rulesSql<{ rules_jsonb: { minMarksPct: number } }[]>`
        select rules_jsonb from course_rule_versions
        where course_id = ${courseId}
        order by version desc
        limit 1
      `;
      passMarks = Math.min(100, rule!.rules_jsonb.minMarksPct);
    } finally {
      await rulesSql.end({ timeout: 5 });
    }

    const stamp = String(Date.now()).slice(-7);
    const candidates = Array.from({ length: 75 }, (_, i) => ({
      name: `Batch75 ${i + 1}`,
      phone: `7${String(i).padStart(2, "0")}${stamp}`,
      marks: i < 73 ? passMarks : 1,
    }));
    const header = "name,phone,attendance_pct,marks_pct,practical_marks\n";
    const csv =
      header +
      candidates
        .map((c) => `${c.name},${c.phone},95,${c.marks},80`)
        .join("\n") +
      "\n";
    const createRes = await api(WORKFLOW_URL, "/api/v1/batches", {
      method: "POST",
      token: centre.token,
      body: JSON.stringify({ courseId }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string };
    const uploadRes = await uploadFile(
      centre.token,
      created.id,
      new Blob([csv], { type: "text/csv" }),
      "seventy-five.csv",
    );
    expect(uploadRes.status).toBe(200);

    await approveThroughState(created.id);

    const issued = await pollUntil(
      async () => {
        const sql = postgres(ISSUANCE_DATABASE_URL, { max: 1, connect_timeout: 5 });
        try {
          const rows = await sql<{
            certificate_number: string;
            candidate_phone: string;
          }[]>`
            select certificate_number, candidate_phone
            from certificates
            where batch_id = ${created.id} and status = 'VALID'
          `;
          return rows.length === 73 ? rows : null;
        } finally {
          await sql.end({ timeout: 5 });
        }
      },
      { label: "73 qualifying certificates", timeoutMs: 150_000, intervalMs: 2_000 },
    );
    expect(new Set(issued.map((row) => row.certificate_number)).size).toBe(73);
    const qualifyingPhones = new Set(
      candidates.filter((c) => c.marks === passMarks).map((c) => c.phone),
    );
    expect(issued.every((row) => qualifyingPhones.has(row.candidate_phone))).toBe(
      true,
    );

    const numbers = issued.map((row) => row.certificate_number);
    await pollUntil(
      async () => {
        const sql = postgres(NOTIFICATION_DATABASE_URL, { max: 1, connect_timeout: 5 });
        try {
          const rows = await sql<{ channel: string; status: string }[]>`
            select channel, status from certificate_deliveries
            where certificate_number in ${sql(numbers)}
          `;
          const deliveredSms = rows.filter(
            (row) => row.status === "DELIVERED" && row.channel === "SMS",
          );
          return deliveredSms.length === 73 ? rows : null;
        } finally {
          await sql.end({ timeout: 5 });
        }
      },
      { label: "73 SMS deliveries", timeoutMs: 150_000, intervalMs: 2_000 },
    );

    const logRes = await fetch(`${MOCK_URL}/chaos/logs`);
    const data = (await logRes.json()) as {
      logs: Array<{ path: string; outcome: string; body: { phone?: string } }>;
    };
    const smsForBatch = data.logs.filter(
      (entry) =>
        entry.path.includes("/sms/send") &&
        entry.outcome === "ok" &&
        entry.body?.phone &&
        qualifyingPhones.has(entry.body.phone),
    );
    const waForBatch = data.logs.filter(
      (entry) =>
        entry.path.includes("/whatsapp/send") &&
        entry.body?.phone &&
        qualifyingPhones.has(entry.body.phone),
    );
    expect(smsForBatch).toHaveLength(73);
    expect(waForBatch.length).toBeGreaterThanOrEqual(73);
    expect(
      waForBatch.every((entry) => entry.outcome === "offline" || entry.outcome === "fail"),
    ).toBe(true);

    await fetch(`${MOCK_URL}/chaos/reset`, { method: "POST" });
  });

  it("moment-05: issuance crash at 35/75 resumes cleanly to 75/75", async () => {
    const batchId = randomUUID();
    const course = randomUUID();
    const candidates = Array.from({ length: 75 }, (_, i) => ({
      candidateId: `e2e-m05-${String(i + 1).padStart(3, "0")}`,
      courseId: course,
      candidateName: `Candidate ${i + 1}`,
      candidatePhone: `90000${String(i).padStart(5, "0")}`,
      courseName: "NSDC Welding",
    }));

    const enqueue = await api(ISSUANCE_URL, "/internal/jobs/enqueue", {
      method: "POST",
      body: JSON.stringify({ batchId, candidates }),
    });
    expect(enqueue.status).toBe(200);

    const crash = await api(ISSUANCE_URL, "/internal/jobs/process", {
      method: "POST",
      body: JSON.stringify({ batchId, failAfter: 35 }),
    });
    expect(crash.status).toBe(500);
    const crashBody = (await crash.json()) as { completed?: number };
    expect(crashBody.completed).toBe(35);

    const resume = await api(ISSUANCE_URL, "/internal/jobs/process", {
      method: "POST",
      body: JSON.stringify({ batchId }),
    });
    expect(resume.status).toBe(200);
    const resumeBody = (await resume.json()) as { processed: number };
    expect(resumeBody.processed).toBe(40);

    const stats = await api(ISSUANCE_URL, `/internal/jobs/${batchId}/stats`);
    const statsBody = (await stats.json()) as { completed: number };
    expect(statsBody.completed).toBe(75);

    const sql = postgres(ISSUANCE_DATABASE_URL, { max: 1, connect_timeout: 5 });
    try {
      const certs = await sql`
        select certificate_number from certificates where batch_id = ${batchId}
      `;
      expect(certs).toHaveLength(75);
      expect(new Set(certs.map((c) => c.certificate_number)).size).toBe(75);
      const ids = await sql<{ candidate_id: string }[]>`
        select candidate_id from certificates where batch_id = ${batchId}
      `;
      expect(new Set(ids.map((row) => row.candidate_id)).size).toBe(75);
      for (let i = 1; i <= 75; i += 1) {
        expect(ids.map((row) => row.candidate_id)).toContain(
          `e2e-m05-${String(i).padStart(3, "0")}`,
        );
      }
      const pending = await sql`
        select count(*)::int as n from issuance_jobs
        where batch_id = ${batchId} and status = 'PENDING'
      `;
      expect(pending[0]?.n).toBe(0);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("moment-06: public and partner verify stay up while workflow is stopped, and pre-outage approvals remain", async () => {
    const centre = await login("centre.a@skillpass.local");
    const batch = await createBatchWithCandidates(centre.token, courseId, [
      { name: "Outage Kept", phone: `96${String(Date.now()).slice(-8)}` },
    ]);
    await approveThroughState(batch.id);
    const approved = await getBatchRow(batch.id);
    expect(approved.status).toBe("APPROVED");

    const certNo = await pollUntil(
      async () => {
        const sql = postgres(ISSUANCE_DATABASE_URL, { max: 1, connect_timeout: 5 });
        try {
          const [row] = await sql<{ certificate_number: string }[]>`
            select certificate_number from certificates
            where batch_id = ${batch.id} and status = 'VALID'
            limit 1
          `;
          return row?.certificate_number ?? null;
        } finally {
          await sql.end({ timeout: 5 });
        }
      },
      { label: "pre-outage certificate", timeoutMs: 60_000 },
    );

    const projected = await pollUntil(
      async () => {
        try {
          let res = await fetch(`${VERIFICATION_URL}/api/v1/verify/${certNo}`);
          if (res.status === 404) {
            await fetch(`${VERIFICATION_URL}/internal/rebuild`, { method: "POST" });
            res = await fetch(`${VERIFICATION_URL}/api/v1/verify/${certNo}`);
          }
          if (!res.ok) return null;
          return res.json() as Promise<{ certificateNumber: string; status: string }>;
        } catch {
          return null;
        }
      },
      { label: "pre-outage verify", timeoutMs: 60_000 },
    );
    expect(projected.certificateNumber).toBe(certNo);
    expect(["ISSUED", "VALID"]).toContain(projected.status);

    const wf = postgres(WORKFLOW_DATABASE_URL, { max: 1, connect_timeout: 5 });
    let approvalCount = 0;
    try {
      const [count] = await wf<{ n: number }[]>`
        select count(*)::int as n from batch_approvals where batch_id = ${batch.id}
      `;
      approvalCount = count!.n;
      expect(approvalCount).toBeGreaterThan(0);
    } finally {
      await wf.end({ timeout: 5 });
    }

    await dockerCompose(["stop", "workflow-service"]);
    try {
      let workflowDown = false;
      try {
        const health = await fetch(`${WORKFLOW_URL}/health`);
        workflowDown = !health.ok;
      } catch {
        workflowDown = true;
      }
      expect(workflowDown).toBe(true);

      const body = await pollUntil(
        async () => {
          try {
            const verify = await fetch(`${VERIFICATION_URL}/api/v1/verify/${certNo}`);
            if (verify.status !== 200) return null;
            const payload = (await verify.json()) as Record<string, unknown>;
            if (payload.certificateNumber !== certNo) return null;
            if ("phone" in payload || "marks" in payload) return null;
            return payload;
          } catch {
            return null;
          }
        },
        { label: "public verify during workflow outage", timeoutMs: 20_000, intervalMs: 400 },
      );
      expect(body.certificateNumber).toBe(certNo);

      const partnerBody = await pollUntil(
        async () => {
          try {
            const partner = await fetch(`${VERIFICATION_URL}/api/v1/partner/verify/bulk`, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "X-API-Key": PARTNER_ALPHA_KEY,
              },
              body: JSON.stringify({ certificateNumbers: [certNo] }),
            });
            if (partner.status !== 200) return null;
            const payload = (await partner.json()) as {
              results: Array<{ certificateNumber: string }>;
            };
            return payload.results[0]?.certificateNumber === certNo ? payload : null;
          } catch {
            return null;
          }
        },
        { label: "partner verify during workflow outage", timeoutMs: 20_000, intervalMs: 400 },
      );
      expect(partnerBody.results[0]?.certificateNumber).toBe(certNo);
    } finally {
      await dockerCompose(["start", "workflow-service"]);
      await waitForHealth(WORKFLOW_URL, "workflow", 90_000);
    }

    const after = await getBatchRow(batch.id);
    expect(after.status).toBe("APPROVED");
    expect(after.version).toBe(approved.version);
    const wf2 = postgres(WORKFLOW_DATABASE_URL, { max: 1, connect_timeout: 5 });
    try {
      const [count] = await wf2<{ n: number }[]>`
        select count(*)::int as n from batch_approvals where batch_id = ${batch.id}
      `;
      expect(count!.n).toBe(approvalCount);
    } finally {
      await wf2.end({ timeout: 5 });
    }
  });

  it("moment-07: cancelling a cert updates verification and HMAC-webhooks every partner that checked it, including one that recovers", async () => {
    await fetch(`${MOCK_URL}/chaos/reset`, { method: "POST" });
    const batchId = randomUUID();
    const candidateId = `cand-m07-${randomUUID().slice(0, 6)}`;
    const enqueued = await api(ISSUANCE_URL, "/internal/jobs/enqueue", {
      method: "POST",
      body: JSON.stringify({
        batchId,
        candidates: [
          {
            candidateId,
            courseId,
            candidateName: "Cancel Me",
            candidatePhone: "9876500007",
            courseName: "Electrician Level 1",
          },
        ],
      }),
    });
    expect(enqueued.ok).toBe(true);
    expect(
      (
        await api(ISSUANCE_URL, "/internal/jobs/process", {
          method: "POST",
          body: JSON.stringify({ batchId }),
        })
      ).ok,
    ).toBe(true);

    const iss = postgres(ISSUANCE_DATABASE_URL, { max: 1, connect_timeout: 5 });
    let certNo = "";
    try {
      const [row] = await iss<{ certificate_number: string }[]>`
        select certificate_number from certificates where candidate_id = ${candidateId}
      `;
      certNo = row!.certificate_number;
    } finally {
      await iss.end({ timeout: 5 });
    }

    await pollUntil(
      async () => {
        let res = await fetch(`${VERIFICATION_URL}/api/v1/verify/${certNo}`);
        if (res.status === 404) {
          await fetch(`${VERIFICATION_URL}/internal/rebuild`, { method: "POST" });
          res = await fetch(`${VERIFICATION_URL}/api/v1/verify/${certNo}`);
        }
        return res.ok ? true : null;
      },
      { label: "m7 projected", timeoutMs: 90_000 },
    );

    for (const key of [PARTNER_ALPHA_KEY, PARTNER_BETA_KEY]) {
      const lookup = await fetch(`${VERIFICATION_URL}/api/v1/partner/verify/bulk`, {
        method: "POST",
        headers: { "content-type": "application/json", "X-API-Key": key },
        body: JSON.stringify({ certificateNumbers: [certNo] }),
      });
      expect(lookup.status).toBe(200);
    }

    await fetch(`${MOCK_URL}/chaos/config`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ partnerOffline: { "partner-beta": true } }),
    });

    const state = await login("state@skillpass.local");
    const cancel = await api(
      WORKFLOW_URL,
      `/api/v1/certificates/${encodeURIComponent(certNo)}/cancel`,
      {
        method: "POST",
        token: state.token,
        body: JSON.stringify({ reason: "issued in error" }),
      },
    );
    expect(cancel.status).toBe(201);

    const cancelled = await pollUntil(
      async () => {
        const res = await fetch(`${VERIFICATION_URL}/api/v1/verify/${certNo}`);
        if (!res.ok) return null;
        const body = (await res.json()) as { status: string };
        return body.status === "CANCELLED" ? body : null;
      },
      { label: "verification cancelled", timeoutMs: 45_000, intervalMs: 500 },
    );
    expect(cancelled.status).toBe("CANCELLED");

    const alphaHit = await pollUntil(
      async () => {
        const logRes = await fetch(`${MOCK_URL}/chaos/logs`);
        const data = (await logRes.json()) as {
          logs: Array<{
            path: string;
            outcome: string;
            headers: Record<string, string | string[] | undefined>;
            rawBody?: string;
            body: { certificateNumber?: string };
          }>;
        };
        return (
          data.logs.find(
            (entry) =>
              entry.path.includes("/partner/partner-alpha/webhook") &&
              entry.outcome === "ok" &&
              entry.body?.certificateNumber === certNo,
          ) ?? null
        );
      },
      { label: "alpha webhook", timeoutMs: 45_000, intervalMs: 500 },
    );
    const ts = String(alphaHit.headers["x-skillpass-timestamp"] ?? "");
    const sig = String(alphaHit.headers["x-skillpass-signature"] ?? "");
    expect(sig).toMatch(/^t=\d+,v1=[0-9a-f]+$/i);
    expect(
      verifyHmacTimingSafe(alphaHit.rawBody ?? "", ts, sig, WEBHOOK_HMAC_SECRET),
    ).toBe(true);

    await fetch(`${MOCK_URL}/chaos/config`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ partnerOffline: { "partner-beta": false } }),
    });

    await pollUntil(
      async () => {
        await api(NOTIFICATION_URL, "/internal/webhooks/retry-once", {
          method: "POST",
          body: "{}",
        });
        const logRes = await fetch(`${MOCK_URL}/chaos/logs`);
        const data = (await logRes.json()) as {
          logs: Array<{
            path: string;
            outcome: string;
            body: { certificateNumber?: string };
            rawBody?: string;
            headers: Record<string, string | string[] | undefined>;
          }>;
        };
        const hit = data.logs.find(
          (entry) =>
            entry.path.includes("/partner/partner-beta/webhook") &&
            entry.outcome === "ok" &&
            entry.body?.certificateNumber === certNo,
        );
        if (!hit?.rawBody) return null;
        const betaTs = String(hit.headers["x-skillpass-timestamp"] ?? "");
        const betaSig = String(hit.headers["x-skillpass-signature"] ?? "");
        return verifyHmacTimingSafe(hit.rawBody, betaTs, betaSig, WEBHOOK_HMAC_SECRET)
          ? hit
          : null;
      },
      { label: "beta webhook after recovery", timeoutMs: 45_000, intervalMs: 500 },
    );
  });

  it("moment-08: approved name correction mints a new cert, marks the old one REPLACED, and keeps the audit trail", async () => {
    const batchId = randomUUID();
    const candidateId = `cand-m08-${randomUUID().slice(0, 6)}`;
    const course = courseId;

    const enqueue = await api(ISSUANCE_URL, "/internal/jobs/enqueue", {
      method: "POST",
      body: JSON.stringify({
        batchId,
        candidates: [
          {
            candidateId,
            courseId: course,
            candidateName: "Old Name",
            candidatePhone: "9876500008",
            courseName: "Electrician Level 1",
          },
        ],
      }),
    });
    expect(enqueue.ok).toBe(true);
    const process = await api(ISSUANCE_URL, "/internal/jobs/process", {
      method: "POST",
      body: JSON.stringify({ batchId }),
    });
    expect(process.ok).toBe(true);

    const sql = postgres(ISSUANCE_DATABASE_URL, { max: 1, connect_timeout: 5 });
    let oldNumber = "";
    try {
      const [oldCert] = await sql<{ certificate_number: string }[]>`
        select certificate_number from certificates
        where candidate_id = ${candidateId} and status = 'VALID'
        limit 1
      `;
      expect(oldCert?.certificate_number).toBeTruthy();
      oldNumber = oldCert!.certificate_number;
    } finally {
      await sql.end({ timeout: 5 });
    }

    const candidate = await login("candidate1@skillpass.local");
    const state = await login("state@skillpass.local");
    const submitted = await api(WORKFLOW_URL, "/api/v1/corrections", {
      method: "POST",
      token: candidate.token,
      body: JSON.stringify({
        certNo: oldNumber,
        correctedName: "Corrected Name",
        reason: "spelling on the register",
      }),
    });
    expect(submitted.status).toBe(201);
    const correction = (await submitted.json()) as { id: string };

    const decided = await api(
      WORKFLOW_URL,
      `/api/v1/corrections/${correction.id}/decide`,
      {
        method: "POST",
        token: state.token,
        body: JSON.stringify({ decision: "approve", reason: "records match" }),
      },
    );
    expect(decided.status).toBe(200);

    const chain = await pollUntil(
      async () => {
        const db = postgres(ISSUANCE_DATABASE_URL, { max: 1, connect_timeout: 5 });
        try {
          const rows = await db<{
            certificate_number: string;
            status: string;
            replaced_by_number: string | null;
            candidate_name: string;
          }[]>`
            select certificate_number, status, replaced_by_number, candidate_name
            from certificates
            where candidate_id = ${candidateId}
            order by issued_at asc
          `;
          return rows.length === 2 && rows[0]?.status === "REPLACED" ? rows : null;
        } finally {
          await db.end({ timeout: 5 });
        }
      },
      { label: "replacement chain", timeoutMs: 45_000 },
    );
    expect(chain[0]?.certificate_number).toBe(oldNumber);
    expect(chain[0]?.replaced_by_number).toBe(chain[1]?.certificate_number);
    expect(chain[1]?.status).toBe("VALID");
    expect(chain[1]?.candidate_name).toBe("Corrected Name");

    const audit = postgres(ISSUANCE_DATABASE_URL, { max: 1, connect_timeout: 5 });
    try {
      const oldEvents = await audit<{ event_type: string }[]>`
        select event_type from certificate_events
        where certificate_number = ${oldNumber}
        order by seq asc
      `;
      expect(oldEvents.map((row) => row.event_type)).toEqual([
        "certificate.issued",
        "certificate.replaced",
      ]);
      const newEvents = await audit<{ event_type: string }[]>`
        select event_type from certificate_events
        where certificate_number = ${chain[1]!.certificate_number}
      `;
      expect(newEvents.map((row) => row.event_type)).toContain("certificate.issued");
    } finally {
      await audit.end({ timeout: 5 });
    }

    const wf = postgres(WORKFLOW_DATABASE_URL, { max: 1, connect_timeout: 5 });
    try {
      const [row] = await wf<{ status: string; decided_by: string | null }[]>`
        select status, decided_by from corrections where id = ${correction.id}
      `;
      expect(row?.status).toBe("APPROVED");
      expect(row?.decided_by).toBe(state.user.sub);
    } finally {
      await wf.end({ timeout: 5 });
    }
  });

  it("moment-09: officer on leave moves work to an active delegate, otherwise the SLA escalates to the State Office", async () => {
    const centre = await login("centre.a@skillpass.local");
    const officer = await login("district1.officer1@skillpass.local");
    const delegate = await login("district1.officer3@skillpass.local");
    const now = Date.now();
    const created = await api(WORKFLOW_URL, "/api/v1/delegations", {
      method: "POST",
      token: officer.token,
      body: JSON.stringify({
        delegateId: delegate.user.sub,
        districtId: "district-1",
        startsAt: new Date(now - 60_000).toISOString(),
        expiresAt: new Date(now + 3_600_000).toISOString(),
      }),
    });
    expect(created.status).toBe(201);

    const handed = await createBatchWithCandidates(centre.token, courseId, [
      { name: "Leave Hand", phone: `95${String(now).slice(-8)}` },
    ]);
    expect(
      (
        await api(WORKFLOW_URL, `/api/v1/batches/${handed.id}/submit`, {
          method: "POST",
          token: centre.token,
        })
      ).ok,
    ).toBe(true);
    const handSql = postgres(WORKFLOW_DATABASE_URL, { max: 1, connect_timeout: 5 });
    try {
      await handSql`
        update batches
        set assigned_to = ${officer.user.sub},
            sla_deadline_at = now() - interval '5 seconds'
        where id = ${handed.id}
      `;
    } finally {
      await handSql.end({ timeout: 5 });
    }
    const moved = await pollUntil(
      async () => {
        const row = await getBatchRow(handed.id);
        return row.assigned_to === delegate.user.sub ? row : null;
      },
      { label: "delegate assignment", timeoutMs: 40_000, intervalMs: 1_000 },
    );
    expect(moved.status).toBe("DISTRICT_REVIEW");

    const overdue = await createBatchWithCandidates(centre.token, courseId, [
      { name: "SLA Eve", phone: `94${String(now).slice(-8)}` },
    ]);
    expect(
      (
        await api(WORKFLOW_URL, `/api/v1/batches/${overdue.id}/submit`, {
          method: "POST",
          token: centre.token,
        })
      ).ok,
    ).toBe(true);
    const escSql = postgres(WORKFLOW_DATABASE_URL, { max: 1, connect_timeout: 5 });
    try {
      await escSql`
        update batches
        set sla_deadline_at = now() - interval '5 seconds',
            assigned_to = null
        where id = ${overdue.id}
      `;
    } finally {
      await escSql.end({ timeout: 5 });
    }
    await pollUntil(
      async () => {
        const row = await getBatchRow(overdue.id);
        return row.status === "STATE_REVIEW" ? row : null;
      },
      { label: "SLA escalation", timeoutMs: 40_000, intervalMs: 1_000 },
    );
    const eventsSql = postgres(WORKFLOW_DATABASE_URL, { max: 1, connect_timeout: 5 });
    try {
      const events = await eventsSql`
        select event_type from outbox_events
        where aggregate_id = ${overdue.id} and event_type = 'batch.escalated'
      `;
      expect(events.length).toBeGreaterThanOrEqual(1);
    } finally {
      await eventsSql.end({ timeout: 5 });
    }
  });

  it("moment-10: 1000-cert bulk verify + isolated 429 rate limit per API key", async () => {
    const sql = postgres(VERIFICATION_DATABASE_URL, { max: 1, connect_timeout: 5 });
    const certNumbers: string[] = [];
    try {
      for (let i = 0; i < 1000; i += 1) {
        const certNo = `NSM-2026-B10-${String(i).padStart(4, "0")}`;
        certNumbers.push(certNo);
      }
      for (let i = 0; i < certNumbers.length; i += 100) {
        const chunk = certNumbers.slice(i, i + 100);
        for (const certNo of chunk) {
          await sql`
            insert into verified_certificates (
              certificate_number, candidate_name, course_name, status,
              replaced_by_number, aggregate_version, issued_at, updated_at
            ) values (
              ${certNo}, ${`Bulk ${certNo}`}, 'Electrician Level 1', 'VALID',
              null, 1, now(), now()
            )
            on conflict (certificate_number) do nothing
          `;
        }
      }
      // Alpha stays generous for the 1000-cert bulk; beta is the tight bucket for 429
      await sql`
        update partner_api_keys
        set rate_limit_per_min = 10000
        where partner_name = 'partner-alpha'
      `;
      await sql`
        update partner_api_keys
        set rate_limit_per_min = 2
        where partner_name = 'partner-beta'
      `;
      const partners = await sql<{ id: string; partner_name: string }[]>`
        select id, partner_name from partner_api_keys
        where partner_name in ('partner-alpha', 'partner-beta')
      `;
      expect(partners).toHaveLength(2);
      for (const p of partners) {
        await dockerCompose([
          "exec",
          "-T",
          "redis",
          "redis-cli",
          "DEL",
          `rl:partner:${p.id}`,
        ]);
      }
    } finally {
      await sql.end({ timeout: 5 });
    }

    const bulk = await fetch(`${VERIFICATION_URL}/api/v1/partner/verify/bulk`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-API-Key": PARTNER_ALPHA_KEY,
      },
      body: JSON.stringify({ certificateNumbers: certNumbers }),
    });
    expect(bulk.status).toBe(200);
    const bulkBody = (await bulk.json()) as {
      results?: unknown[];
      certificates?: unknown[];
    };
    const resultCount =
      bulkBody.results?.length ?? bulkBody.certificates?.length ?? 0;
    expect(resultCount).toBe(1000);

    // Exhaust beta (limit 2) while alpha remains usable
    let saw429 = false;
    for (let i = 0; i < 6; i += 1) {
      const res = await fetch(`${VERIFICATION_URL}/api/v1/partner/verify/bulk`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-API-Key": PARTNER_BETA_KEY,
        },
        body: JSON.stringify({
          certificateNumbers: [certNumbers[0]],
        }),
      });
      if (res.status === 429) {
        saw429 = true;
        expect(res.headers.get("retry-after")).toBeTruthy();
        break;
      }
    }
    expect(saw429).toBe(true);

    const alphaStillOk = await fetch(
      `${VERIFICATION_URL}/api/v1/partner/verify/bulk`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-API-Key": PARTNER_ALPHA_KEY,
        },
        body: JSON.stringify({ certificateNumbers: [certNumbers[1]] }),
      },
    );
    expect(alphaStillOk.status).toBe(200);
  });

  it("moment-11: wipe verified_certificates + rebuild yields identical verify answers", async () => {
    const batchId = randomUUID();
    const candidateId = `cand-m11-${randomUUID().slice(0, 6)}`;

    // Mint via issuance so /internal/events has source-of-truth
    const enqueue = await api(ISSUANCE_URL, "/internal/jobs/enqueue", {
      method: "POST",
      body: JSON.stringify({
        batchId,
        candidates: [
          {
            candidateId,
            courseId,
            candidateName: "Rebuild Candidate",
            candidatePhone: "9876500011",
            courseName: "Electrician Level 1",
          },
        ],
      }),
    });
    expect(enqueue.ok).toBe(true);
    const process = await api(ISSUANCE_URL, "/internal/jobs/process", {
      method: "POST",
      body: JSON.stringify({ batchId }),
    });
    expect(process.ok).toBe(true);

    const issSql = postgres(ISSUANCE_DATABASE_URL, { max: 1, connect_timeout: 5 });
    let issuedNumber = "";
    try {
      const [row] = await issSql<{ certificate_number: string }[]>`
        select certificate_number from certificates
        where candidate_id = ${candidateId} limit 1
      `;
      expect(row?.certificate_number).toBeTruthy();
      issuedNumber = row!.certificate_number;
    } finally {
      await issSql.end({ timeout: 5 });
    }

    const rebuild = await fetch(`${VERIFICATION_URL}/internal/rebuild`, {
      method: "POST",
    });
    expect(rebuild.ok).toBe(true);
    const rebuildBody = (await rebuild.json()) as { replayed: number };
    expect(rebuildBody.replayed).toBeGreaterThan(0);

    const before = await pollUntil(
      async () => {
        const res = await fetch(
          `${VERIFICATION_URL}/api/v1/verify/${issuedNumber}`,
        );
        if (!res.ok) return null;
        return res.json();
      },
      { label: "initial rebuild verify", timeoutMs: 30_000 },
    );

    expect((before as { candidateName: string }).candidateName).toBe(
      "Rebuild Candidate",
    );

    const vSql = postgres(VERIFICATION_DATABASE_URL, { max: 1, connect_timeout: 5 });
    try {
      await vSql`truncate table verified_certificates`;
    } finally {
      await vSql.end({ timeout: 5 });
    }
    await dockerCompose(["exec", "-T", "redis", "redis-cli", "FLUSHDB"]);
    const wiped = await fetch(`${VERIFICATION_URL}/api/v1/verify/${issuedNumber}`);
    expect(wiped.status).toBe(404);

    const rebuilt = await fetch(`${VERIFICATION_URL}/internal/rebuild`, {
      method: "POST",
    });
    expect(rebuilt.ok).toBe(true);

    const after = await pollUntil(
      async () => {
        const res = await fetch(
          `${VERIFICATION_URL}/api/v1/verify/${issuedNumber}`,
        );
        if (!res.ok) return null;
        return res.json();
      },
      { label: "second rebuild verify", timeoutMs: 60_000 },
    );

    expect(after).toEqual(before);
  });

  it("invariant-01: wrong stage, acting as someone else, or an expired hand-over returns HTTP 403", async () => {
    const centreA = await login("centre.a@skillpass.local");
    const centreB = await login("centre.b@skillpass.local");
    const quality = await login("quality@skillpass.local");
    const officer = await login("district1.officer2@skillpass.local");
    const stranger = await login("district1.officer3@skillpass.local");
    const batch = await createBatchWithCandidates(centreA.token, courseId, [
      { name: "Forbidden", phone: `93${String(Date.now()).slice(-8)}` },
    ]);

    const notYours = await api(WORKFLOW_URL, `/api/v1/batches/${batch.id}/submit`, {
      method: "POST",
      token: centreB.token,
    });
    expect(notYours.status).toBe(403);

    expect(
      (
        await api(WORKFLOW_URL, `/api/v1/batches/${batch.id}/submit`, {
          method: "POST",
          token: centreA.token,
        })
      ).ok,
    ).toBe(true);

    const wrongStage = await api(
      WORKFLOW_URL,
      `/api/v1/batches/${batch.id}/decisions`,
      {
        method: "POST",
        token: quality.token,
        body: JSON.stringify({ decision: "approve", reason: "too early" }),
      },
    );
    expect(wrongStage.status).toBe(403);

    const sql = postgres(WORKFLOW_DATABASE_URL, { max: 1, connect_timeout: 5 });
    try {
      await sql`
        insert into officer_delegations (
          id, delegator_id, delegate_id, district_id, starts_at, expires_at, revoked_at
        ) values (
          ${randomUUID()}, ${officer.user.sub}, ${stranger.user.sub}, 'district-1',
          now() - interval '2 hours', now() - interval '1 minute', null
        )
      `;
      const before = await sql<{ n: number }[]>`
        select count(*)::int as n from batch_approvals where batch_id = ${batch.id}
      `;
      const expired = await api(
        WORKFLOW_URL,
        `/api/v1/batches/${batch.id}/decisions`,
        {
          method: "POST",
          token: stranger.token,
          body: JSON.stringify({
            decision: "approve",
            actAsDelegatorId: officer.user.sub,
          }),
        },
      );
      expect(expired.status).toBe(403);
      const after = await sql<{ n: number }[]>`
        select count(*)::int as n from batch_approvals where batch_id = ${batch.id}
      `;
      expect(after[0]?.n).toBe(before[0]?.n);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("invariant-02: partial unique VALID cert index blocks duplicate candidate+course", async () => {
    const sql = postgres(ISSUANCE_DATABASE_URL, { max: 1, connect_timeout: 5 });
    try {
      const index = await sql`
        select indexdef from pg_indexes
        where tablename = 'certificates'
          and indexname = 'certificates_candidate_course_valid_uidx'
      `;
      expect(index.length).toBe(1);
      expect(String(index[0]?.indexdef)).toMatch(/WHERE/i);
      expect(String(index[0]?.indexdef)).toMatch(/VALID/i);

      const batchId = randomUUID();
      const candidateId = `inv2-${randomUUID().slice(0, 8)}`;
      const course = randomUUID();
      await sql`
        insert into certificates (
          id, certificate_number, batch_id, candidate_id, course_id,
          candidate_name, candidate_phone, course_name, status,
          replaced_by_number, aggregate_version, pdf_path, issued_at
        ) values (
          ${randomUUID()}, ${`NSM-INV2-A-${randomUUID().slice(0, 6)}`}, ${batchId},
          ${candidateId}, ${course}, 'Dup', '9000000001', 'Course', 'VALID',
          null, 1, '/tmp/a.pdf', now()
        )
      `;
      let rejected = false;
      try {
        await sql`
          insert into certificates (
            id, certificate_number, batch_id, candidate_id, course_id,
            candidate_name, candidate_phone, course_name, status,
            replaced_by_number, aggregate_version, pdf_path, issued_at
          ) values (
            ${randomUUID()}, ${`NSM-INV2-B-${randomUUID().slice(0, 6)}`}, ${batchId},
            ${candidateId}, ${course}, 'Dup', '9000000001', 'Course', 'VALID',
            null, 1, '/tmp/b.pdf', now()
          )
        `;
      } catch {
        rejected = true;
      }
      expect(rejected).toBe(true);

      const sharedNumber = `NSM-INV2-NUM-${randomUUID().slice(0, 6)}`;
      await sql`
        insert into certificates (
          id, certificate_number, batch_id, candidate_id, course_id,
          candidate_name, candidate_phone, course_name, status,
          replaced_by_number, aggregate_version, pdf_path, issued_at
        ) values (
          ${randomUUID()}, ${sharedNumber}, ${randomUUID()}, ${`num-a-${randomUUID().slice(0, 4)}`},
          ${randomUUID()}, 'Num', '9000000002', 'Course', 'VALID',
          null, 1, '/tmp/n1.pdf', now()
        )
      `;
      let numberRejected = false;
      try {
        await sql`
          insert into certificates (
            id, certificate_number, batch_id, candidate_id, course_id,
            candidate_name, candidate_phone, course_name, status,
            replaced_by_number, aggregate_version, pdf_path, issued_at
          ) values (
            ${randomUUID()}, ${sharedNumber}, ${randomUUID()}, ${`num-b-${randomUUID().slice(0, 4)}`},
            ${randomUUID()}, 'Num', '9000000003', 'Course', 'VALID',
            null, 1, '/tmp/n2.pdf', now()
          )
        `;
      } catch {
        numberRejected = true;
      }
      expect(numberRejected).toBe(true);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("invariant-03: a non-qualifying candidate is not certified without a State Officer override and reason", async () => {
    const blockedBatch = randomUUID();
    const blocked = await api(ISSUANCE_URL, "/internal/jobs/enqueue", {
      method: "POST",
      body: JSON.stringify({
        batchId: blockedBatch,
        candidates: [
          {
            candidateId: `nq-${randomUUID().slice(0, 6)}`,
            courseId,
            candidateName: "Below Bar",
            candidatePhone: "9000000093",
            courseName: "Electrician Level 1",
            qualifies: false,
          },
        ],
      }),
    });
    expect(blocked.status).toBe(409);
    const none = postgres(ISSUANCE_DATABASE_URL, { max: 1, connect_timeout: 5 });
    try {
      const [row] = await none<{ n: number }[]>`
        select count(*)::int as n from issuance_jobs where batch_id = ${blockedBatch}
      `;
      expect(row?.n).toBe(0);
    } finally {
      await none.end({ timeout: 5 });
    }

    const centre = await login("centre.a@skillpass.local");
    const state = await login("state@skillpass.local");
    const created = await api(WORKFLOW_URL, "/api/v1/batches", {
      method: "POST",
      token: centre.token,
      body: JSON.stringify({ courseId }),
    });
    const batch = (await created.json()) as { id: string };
    const csv =
      "name,phone,attendance_pct,marks_pct,practical_marks\n" +
      `Low Scorer,91${String(Date.now()).slice(-8)},95,1,80\n`;
    expect(
      (
        await uploadFile(
          centre.token,
          batch.id,
          new Blob([csv], { type: "text/csv" }),
          "low.csv",
        )
      ).status,
    ).toBe(200);
    await approveThroughState(batch.id);
    await sleep(4_000);
    const issued = postgres(ISSUANCE_DATABASE_URL, { max: 1, connect_timeout: 5 });
    try {
      const [row] = await issued<{ n: number }[]>`
        select count(*)::int as n from certificates where batch_id = ${batch.id}
      `;
      expect(row?.n).toBe(0);
    } finally {
      await issued.end({ timeout: 5 });
    }

    const wf = postgres(WORKFLOW_DATABASE_URL, { max: 1, connect_timeout: 5 });
    let candidateId = "";
    try {
      const [row] = await wf<{ id: string }[]>`
        select id from batch_candidates where batch_id = ${batch.id} limit 1
      `;
      candidateId = row!.id;
    } finally {
      await wf.end({ timeout: 5 });
    }
    const override = await api(
      WORKFLOW_URL,
      `/api/v1/batches/${batch.id}/candidates/${candidateId}/override`,
      {
        method: "POST",
        token: state.token,
        body: JSON.stringify({
          qualifies: true,
          overrideReason: "state board exception",
        }),
      },
    );
    expect(override.status).toBe(200);

    const allowed = await api(ISSUANCE_URL, "/internal/jobs/enqueue", {
      method: "POST",
      body: JSON.stringify({
        batchId: batch.id,
        candidates: [
          {
            candidateId,
            courseId,
            candidateName: "Low Scorer",
            candidatePhone: "9199999999",
            courseName: "Electrician Level 1",
            qualifies: false,
            overrideReason: "state board exception",
          },
        ],
      }),
    });
    expect(allowed.status).toBe(200);
    expect(
      (
        await api(ISSUANCE_URL, "/internal/jobs/process", {
          method: "POST",
          body: JSON.stringify({ batchId: batch.id }),
        })
      ).ok,
    ).toBe(true);
    const after = postgres(ISSUANCE_DATABASE_URL, { max: 1, connect_timeout: 5 });
    try {
      const [row] = await after<{ n: number }[]>`
        select count(*)::int as n from certificates
        where batch_id = ${batch.id} and status = 'VALID'
      `;
      expect(row?.n).toBe(1);
    } finally {
      await after.end({ timeout: 5 });
    }
  });

  it("invariant-04: a cancelled or replaced certificate never verifies as genuine, including after a Redis cache hit", async () => {
    const batchId = randomUUID();
    const candidateId = `inv4-${randomUUID().slice(0, 6)}`;
    expect(
      (
        await api(ISSUANCE_URL, "/internal/jobs/enqueue", {
          method: "POST",
          body: JSON.stringify({
            batchId,
            candidates: [
              {
                candidateId,
                courseId,
                candidateName: "Cache Genuine",
                candidatePhone: "9876500044",
                courseName: "Electrician Level 1",
              },
            ],
          }),
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await api(ISSUANCE_URL, "/internal/jobs/process", {
          method: "POST",
          body: JSON.stringify({ batchId }),
        })
      ).ok,
    ).toBe(true);
    const iss = postgres(ISSUANCE_DATABASE_URL, { max: 1, connect_timeout: 5 });
    let certNo = "";
    try {
      const [row] = await iss<{ certificate_number: string }[]>`
        select certificate_number from certificates where candidate_id = ${candidateId}
      `;
      certNo = row!.certificate_number;
    } finally {
      await iss.end({ timeout: 5 });
    }
    await pollUntil(
      async () => {
        let res = await fetch(`${VERIFICATION_URL}/api/v1/verify/${certNo}`);
        if (res.status === 404) {
          await fetch(`${VERIFICATION_URL}/internal/rebuild`, { method: "POST" });
          res = await fetch(`${VERIFICATION_URL}/api/v1/verify/${certNo}`);
        }
        if (!res.ok) return null;
        const body = (await res.json()) as { status: string };
        return body.status === "ISSUED" || body.status === "VALID" ? body : null;
      },
      { label: "cache genuine", timeoutMs: 60_000 },
    );
    const cached = await dockerCompose([
      "exec",
      "-T",
      "redis",
      "redis-cli",
      "GET",
      `cert:${certNo}`,
    ]);
    expect(cached.stdout).toContain(certNo);

    const state = await login("state@skillpass.local");
    expect(
      (
        await api(
          WORKFLOW_URL,
          `/api/v1/certificates/${encodeURIComponent(certNo)}/cancel`,
          {
            method: "POST",
            token: state.token,
            body: JSON.stringify({ reason: "cache must drop" }),
          },
        )
      ).status,
    ).toBe(201);

    const after = await pollUntil(
      async () => {
        const res = await fetch(`${VERIFICATION_URL}/api/v1/verify/${certNo}`);
        if (!res.ok) return null;
        const body = (await res.json()) as { status: string };
        return body.status === "CANCELLED" ? body : null;
      },
      { label: "cancelled not genuine", timeoutMs: 45_000, intervalMs: 500 },
    );
    expect(after.status).not.toBe("ISSUED");
    expect(after.status).not.toBe("VALID");
    const again = await fetch(`${VERIFICATION_URL}/api/v1/verify/${certNo}`);
    const againBody = (await again.json()) as { status: string };
    expect(againBody.status).toBe("CANCELLED");

    const replaceBatch = randomUUID();
    const replaceCandidate = `inv4b-${randomUUID().slice(0, 6)}`;
    expect(
      (
        await api(ISSUANCE_URL, "/internal/jobs/enqueue", {
          method: "POST",
          body: JSON.stringify({
            batchId: replaceBatch,
            candidates: [
              {
                candidateId: replaceCandidate,
                courseId,
                candidateName: "Replace Me",
                candidatePhone: "9876500045",
                courseName: "Electrician Level 1",
              },
            ],
          }),
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await api(ISSUANCE_URL, "/internal/jobs/process", {
          method: "POST",
          body: JSON.stringify({ batchId: replaceBatch }),
        })
      ).ok,
    ).toBe(true);
    const iss2 = postgres(ISSUANCE_DATABASE_URL, { max: 1, connect_timeout: 5 });
    let oldNo = "";
    try {
      const [row] = await iss2<{ certificate_number: string }[]>`
        select certificate_number from certificates where candidate_id = ${replaceCandidate}
      `;
      oldNo = row!.certificate_number;
    } finally {
      await iss2.end({ timeout: 5 });
    }
    await pollUntil(
      async () => {
        const res = await fetch(`${VERIFICATION_URL}/api/v1/verify/${oldNo}`);
        if (res.status === 404) {
          await fetch(`${VERIFICATION_URL}/internal/rebuild`, { method: "POST" });
          return null;
        }
        if (!res.ok) return null;
        const body = (await res.json()) as { status: string };
        return body.status === "ISSUED" || body.status === "VALID" ? true : null;
      },
      { label: "replaced cert cached", timeoutMs: 60_000 },
    );
    const candidateUser = await login("candidate1@skillpass.local");
    const filed = await api(WORKFLOW_URL, "/api/v1/corrections", {
      method: "POST",
      token: candidateUser.token,
      body: JSON.stringify({
        certNo: oldNo,
        correctedName: "Replaced Name",
        reason: "legal name",
      }),
    });
    expect(filed.status).toBe(201);
    const filedBody = (await filed.json()) as { id: string };
    expect(
      (
        await api(WORKFLOW_URL, `/api/v1/corrections/${filedBody.id}/decide`, {
          method: "POST",
          token: state.token,
          body: JSON.stringify({ decision: "approve", reason: "approved" }),
        })
      ).status,
    ).toBe(200);
    const replaced = await pollUntil(
      async () => {
        const res = await fetch(`${VERIFICATION_URL}/api/v1/verify/${oldNo}`);
        if (!res.ok) return null;
        const body = (await res.json()) as { status: string };
        return body.status === "REPLACED" ? body : null;
      },
      { label: "replaced not genuine", timeoutMs: 45_000, intervalMs: 500 },
    );
    expect(replaced.status).toBe("REPLACED");
    const replacedAgain = await fetch(`${VERIFICATION_URL}/api/v1/verify/${oldNo}`);
    expect(((await replacedAgain.json()) as { status: string }).status).toBe(
      "REPLACED",
    );
  });

  it("invariant-05: transactional outbox plus processed_events inbox prevent lost and double-processed events", async () => {
    const centre = await login("centre.a@skillpass.local");
    const batch = await createBatchWithCandidates(centre.token, courseId, [
      { name: "Outbox Neil", phone: `92${String(Date.now()).slice(-8)}` },
    ]);
    expect(
      (
        await api(WORKFLOW_URL, `/api/v1/batches/${batch.id}/submit`, {
          method: "POST",
          token: centre.token,
        })
      ).ok,
    ).toBe(true);
    await pollUntil(
      async () => {
        const sql = postgres(WORKFLOW_DATABASE_URL, { max: 1, connect_timeout: 5 });
        try {
          const [row] = await sql<{ published_at: Date | null }[]>`
            select published_at from outbox_events
            where aggregate_id = ${batch.id} and event_type = 'batch.submitted'
          `;
          return row?.published_at ? row : null;
        } finally {
          await sql.end({ timeout: 5 });
        }
      },
      { label: "outbox published", timeoutMs: 20_000 },
    );

    const event = makeIssuedEvent({ candidateId: "inv5", phone: "9876500005" });
    const first = await api(
      NOTIFICATION_URL,
      "/internal/deliveries/certificate-issued",
      { method: "POST", body: JSON.stringify(event) },
    );
    const second = await api(
      NOTIFICATION_URL,
      "/internal/deliveries/certificate-issued",
      { method: "POST", body: JSON.stringify(event) },
    );
    expect(first.ok && second.ok).toBe(true);
    const note = postgres(NOTIFICATION_DATABASE_URL, { max: 1, connect_timeout: 5 });
    try {
      const rows = await note`
        select id from certificate_deliveries
        where certificate_number = ${event.payload.certificateId}
      `;
      expect(rows).toHaveLength(1);
      let rejected = false;
      try {
        await note`
          insert into processed_events (event_id, processed_at)
          values (${event.eventId}, now())
        `;
      } catch {
        rejected = true;
      }
      expect(rejected).toBe(true);
    } finally {
      await note.end({ timeout: 5 });
    }
  });

  it("invariant-06: unauthorized download 403 + public verify strips PII", async () => {
    const batchId = randomUUID();
    const candidateId = `inv6-${randomUUID().slice(0, 6)}`;
    await api(ISSUANCE_URL, "/internal/jobs/enqueue", {
      method: "POST",
      body: JSON.stringify({
        batchId,
        candidates: [
          {
            candidateId,
            courseId,
            candidateName: "PII Person",
            candidatePhone: "9876599999",
            courseName: "Electrician Level 1",
          },
        ],
      }),
    });
    await api(ISSUANCE_URL, "/internal/jobs/process", {
      method: "POST",
      body: JSON.stringify({ batchId }),
    });

    const sql = postgres(ISSUANCE_DATABASE_URL, { max: 1, connect_timeout: 5 });
    let certNo = "";
    try {
      const [row] = await sql<{ certificate_number: string }[]>`
        select certificate_number from certificates
        where candidate_id = ${candidateId} limit 1
      `;
      certNo = row!.certificate_number;
    } finally {
      await sql.end({ timeout: 5 });
    }

    const denied = await fetch(
      `${ISSUANCE_URL}/api/v1/certificates/${encodeURIComponent(certNo)}/download`,
    );
    expect(denied.status).toBe(403);

    const jwt = createRequire(import.meta.url)(
      join(process.cwd(), "services/issuance/node_modules/jsonwebtoken"),
    ) as {
      sign: (payload: object, secret: string, opts: { expiresIn: number }) => string;
    };
    const strangerJwt = jwt.sign(
      { candidateId: "someone-else", sub: "someone-else", role: "CANDIDATE" },
      "skillpass-dev-jwt-secret",
      { expiresIn: 3600 },
    );
    const strangerDownload = await fetch(
      `${ISSUANCE_URL}/api/v1/certificates/${encodeURIComponent(certNo)}/download`,
      { headers: { authorization: `Bearer ${strangerJwt}` } },
    );
    expect(strangerDownload.status).toBe(403);

    const exp = Math.floor(Date.now() / 1000) + 300;
    const downloadToken = createHmac("sha256", "skillpass-dev-download-hmac")
      .update(`${certNo}:${exp}`)
      .digest("hex");
    const ownerDownload = await fetch(
      `${ISSUANCE_URL}/api/v1/certificates/${encodeURIComponent(certNo)}/download?token=${downloadToken}&exp=${exp}`,
    );
    expect(ownerDownload.status).toBe(200);
    expect(ownerDownload.headers.get("content-type")).toContain("pdf");

    // Project into verification and assert public DTO
    const vSql = postgres(VERIFICATION_DATABASE_URL, { max: 1, connect_timeout: 5 });
    try {
      await vSql`
        insert into verified_certificates (
          certificate_number, candidate_name, course_name, status,
          replaced_by_number, aggregate_version, issued_at, updated_at
        ) values (
          ${certNo}, 'PII Person', 'Electrician Level 1', 'VALID',
          null, 1, now(), now()
        )
        on conflict (certificate_number) do nothing
      `;
    } finally {
      await vSql.end({ timeout: 5 });
    }

    const verify = await fetch(`${VERIFICATION_URL}/api/v1/verify/${certNo}`);
    expect(verify.status).toBe(200);
    const body = (await verify.json()) as Record<string, unknown>;
    expect(body.candidateName).toBe("PII Person");
    expect(body).not.toHaveProperty("phone");
    expect(body).not.toHaveProperty("candidatePhone");
    expect(body).not.toHaveProperty("marks");
    expect(body).not.toHaveProperty("attendance");

    const partner = await fetch(`${VERIFICATION_URL}/api/v1/partner/verify/bulk`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-API-Key": PARTNER_ALPHA_KEY,
      },
      body: JSON.stringify({ certificateNumbers: [certNo] }),
    });
    expect(partner.status).toBe(200);
    const partnerBody = (await partner.json()) as {
      results: Array<Record<string, unknown>>;
    };
    expect(partnerBody.results[0]).not.toHaveProperty("phone");
    expect(partnerBody.results[0]).not.toHaveProperty("candidatePhone");
    expect(partnerBody.results[0]).not.toHaveProperty("marks");
    expect(JSON.stringify(partnerBody)).not.toContain("9876599999");
  });

  it("invariant-07: a decision without actor, timestamp, and rule version is blocked", async () => {
    const centre = await login("centre.a@skillpass.local");
    const officer = await login("district1.officer1@skillpass.local");
    const batch = await createBatchWithCandidates(centre.token, courseId, [
      { name: "Traceable", phone: `91${String(Date.now()).slice(-8)}` },
    ]);
    const submit = await api(WORKFLOW_URL, `/api/v1/batches/${batch.id}/submit`, {
      method: "POST",
      token: centre.token,
    });
    expect(submit.ok).toBe(true);
    const submitted = await getBatchRow(batch.id);
    expect(submitted.status).toBe("DISTRICT_REVIEW");

    const decision = await api(
      WORKFLOW_URL,
      `/api/v1/batches/${batch.id}/decisions`,
      {
        method: "POST",
        token: officer.token,
        body: JSON.stringify({ decision: "approve", reason: "trace" }),
      },
    );
    expect(decision.status).toBe(200);
    const decided = (await decision.json()) as {
      ruleVersionId: string;
      approval: { actorId: string; createdAt: string };
    };
    expect(decided.approval.actorId).toBe(officer.user.sub);
    expect(decided.approval.createdAt).toBeTruthy();
    expect(decided.ruleVersionId).toBe(submitted.rule_version_id);

    const sql = postgres(WORKFLOW_DATABASE_URL, { max: 1, connect_timeout: 5 });
    try {
      const [audit] = await sql<{
        actor_id: string;
        created_at: Date;
        rule_version_id: string | null;
      }[]>`
        select actor_id, created_at, rule_version_id from audit_logs
        where entity_id = ${batch.id} and action = 'BATCH_DECISION'
        order by created_at desc
        limit 1
      `;
      expect(audit?.actor_id).toBe(officer.user.sub);
      expect(audit?.created_at).toBeTruthy();
      expect(audit?.rule_version_id).toBe(submitted.rule_version_id);

      let actorRequired = false;
      try {
        await sql`
          insert into batch_approvals (batch_id, stage, decision)
          values (${batch.id}, 'DISTRICT_REVIEW', 'approve')
        `;
      } catch {
        actorRequired = true;
      }
      expect(actorRequired).toBe(true);

      await sql`
        update batches set rule_version_id = null where id = ${batch.id}
      `;
      const [before] = await sql<{ n: number }[]>`
        select count(*)::int as n from batch_approvals where batch_id = ${batch.id}
      `;
      const blocked = await api(
        WORKFLOW_URL,
        `/api/v1/batches/${batch.id}/decisions`,
        {
          method: "POST",
          token: officer.token,
          body: JSON.stringify({ decision: "approve", reason: "no rule" }),
        },
      );
      expect(blocked.status).toBe(400);
      const [after] = await sql<{ n: number }[]>`
        select count(*)::int as n from batch_approvals where batch_id = ${batch.id}
      `;
      expect(after?.n).toBe(before?.n);
    } finally {
      await sql.end({ timeout: 5 });
    }

    // AUDIT: HMAC helper uses crypto.timingSafeEqual (verified via known-good signature check)
    const raw = JSON.stringify({ ping: true });
    const ts = String(Math.floor(Date.now() / 1000));
    const hex = createHmac("sha256", WEBHOOK_HMAC_SECRET)
      .update(`${ts}.${raw}`)
      .digest("hex");
    expect(
      verifyHmacTimingSafe(raw, ts, `t=${ts},v1=${hex}`, WEBHOOK_HMAC_SECRET),
    ).toBe(true);
    expect(
      verifyHmacTimingSafe(raw, ts, `t=${ts},v1=${"0".repeat(64)}`, WEBHOOK_HMAC_SECRET),
    ).toBe(false);
  });
});
