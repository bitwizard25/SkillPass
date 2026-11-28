import { createHmac, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import postgres from "postgres";

const execFileAsync = promisify(execFile);

export const WORKFLOW_URL =
  process.env.E2E_WORKFLOW_URL ?? "http://localhost:4001";
export const ISSUANCE_URL =
  process.env.E2E_ISSUANCE_URL ?? "http://localhost:4002";
export const VERIFICATION_URL =
  process.env.E2E_VERIFICATION_URL ?? "http://localhost:4003";
export const NOTIFICATION_URL =
  process.env.E2E_NOTIFICATION_URL ?? "http://localhost:4004";
export const MOCK_URL =
  process.env.E2E_MOCK_URL ?? "http://localhost:4010";
export const WEB_URL = process.env.E2E_WEB_URL ?? "http://localhost:3000";

export const WORKFLOW_DATABASE_URL =
  process.env.WORKFLOW_DATABASE_URL ??
  "postgresql://skillpass:skillpass@localhost:5432/workflow_db";
export const ISSUANCE_DATABASE_URL =
  process.env.ISSUANCE_DATABASE_URL ??
  "postgresql://skillpass:skillpass@localhost:5432/issuance_db";
export const VERIFICATION_DATABASE_URL =
  process.env.VERIFICATION_DATABASE_URL ??
  "postgresql://skillpass:skillpass@localhost:5432/verification_db";
export const NOTIFICATION_DATABASE_URL =
  process.env.NOTIFICATION_DATABASE_URL ??
  "postgresql://skillpass:skillpass@localhost:5432/notification_db";

export const SEED_PASSWORD = "password123";
export const PARTNER_ALPHA_KEY = "partner-alpha-key";
export const PARTNER_BETA_KEY = "partner-beta-key";
export const WEBHOOK_HMAC_SECRET =
  process.env.WEBHOOK_HMAC_SECRET ?? "skillpass-webhook-dev-secret";

export type LoginResult = {
  token: string;
  user: {
    sub: string;
    email: string;
    role: string;
    districtId: string | null;
    centreId: string | null;
    name: string;
  };
};

export async function waitForHealth(
  url: string,
  label: string,
  timeoutMs = 120_000,
): Promise<void> {
  const start = Date.now();
  let lastErr: unknown;
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return;
      lastErr = new Error(`${label} health ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
    await sleep(1_500);
  }
  throw new Error(
    `${label} not healthy at ${url}/health: ${String(lastErr)}`,
  );
}

export async function waitForStack(): Promise<void> {
  await Promise.all([
    waitForHealth(WORKFLOW_URL, "workflow"),
    waitForHealth(ISSUANCE_URL, "issuance"),
    waitForHealth(VERIFICATION_URL, "verification"),
    waitForHealth(NOTIFICATION_URL, "notification"),
    waitForHealth(MOCK_URL, "mock-providers"),
  ]);
}

export async function login(email: string): Promise<LoginResult> {
  const res = await fetch(`${WORKFLOW_URL}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: SEED_PASSWORD }),
  });
  if (!res.ok) {
    throw new Error(`login failed for ${email}: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as LoginResult;
}

export async function api(
  base: string,
  path: string,
  init: RequestInit & { token?: string } = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.token) headers.set("authorization", `Bearer ${init.token}`);
  if (init.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const { token: _token, ...rest } = init;
  return fetch(`${base}${path}`, { ...rest, headers });
}

export async function getCourseId(code = "ELEC-101"): Promise<string> {
  const sql = postgres(WORKFLOW_DATABASE_URL, { max: 1, connect_timeout: 5 });
  try {
    const rows = await sql<{ id: string }[]>`
      select id from courses where code = ${code} limit 1
    `;
    const id = rows[0]?.id;
    if (!id) throw new Error(`course ${code} not seeded`);
    return id;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

export function goodCsv(rows: Array<{ name: string; phone: string }>): Buffer {
  const header = "name,phone,attendance_pct,marks_pct,practical_marks\n";
  const body = rows
    .map((r) => `${r.name},${r.phone},90,80,70`)
    .join("\n");
  return Buffer.from(header + body + "\n");
}

export async function createBatchWithCandidates(
  centreToken: string,
  courseId: string,
  candidates: Array<{ name: string; phone: string }>,
): Promise<{ id: string; status: string; version: number; ruleVersionId: string }> {
  const createRes = await api(WORKFLOW_URL, "/api/v1/batches", {
    method: "POST",
    token: centreToken,
    body: JSON.stringify({ courseId }),
  });
  if (!createRes.ok) {
    throw new Error(`create batch: ${createRes.status} ${await createRes.text()}`);
  }
  const batch = (await createRes.json()) as { id: string };

  const form = new FormData();
  form.append(
    "file",
    new Blob([goodCsv(candidates)], { type: "text/csv" }),
    "candidates.csv",
  );
  const uploadRes = await fetch(
    `${WORKFLOW_URL}/api/v1/batches/${batch.id}/candidates/upload`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${centreToken}` },
      body: form,
    },
  );
  if (!uploadRes.ok) {
    throw new Error(`upload: ${uploadRes.status} ${await uploadRes.text()}`);
  }
  const uploaded = (await uploadRes.json()) as {
    batch: {
      id: string;
      status: string;
      version: number;
      ruleVersionId: string;
    };
  };
  return uploaded.batch;
}

export async function approveThroughState(batchId: string): Promise<void> {
  const centre = await login("centre.a@skillpass.local");
  const o1 = await login("district1.officer1@skillpass.local");
  const o2 = await login("district1.officer2@skillpass.local");
  const state = await login("state@skillpass.local");

  const submit = await api(WORKFLOW_URL, `/api/v1/batches/${batchId}/submit`, {
    method: "POST",
    token: centre.token,
  });
  if (!submit.ok) {
    throw new Error(`submit: ${submit.status} ${await submit.text()}`);
  }

  for (const officer of [o1, o2]) {
    const res = await api(WORKFLOW_URL, `/api/v1/batches/${batchId}/decisions`, {
      method: "POST",
      token: officer.token,
      body: JSON.stringify({ decision: "approve", reason: "ok" }),
    });
    if (!res.ok) {
      throw new Error(`district decide: ${res.status} ${await res.text()}`);
    }
  }

  // May land in QUALITY_REVIEW for large batches
  const afterDistrict = await getBatchRow(batchId);
  if (afterDistrict.status === "QUALITY_REVIEW") {
    const quality = await login("quality@skillpass.local");
    const q = await api(WORKFLOW_URL, `/api/v1/batches/${batchId}/decisions`, {
      method: "POST",
      token: quality.token,
      body: JSON.stringify({ decision: "approve", reason: "quality ok" }),
    });
    if (!q.ok) {
      throw new Error(`quality decide: ${q.status} ${await q.text()}`);
    }
  }

  const stateRes = await api(
    WORKFLOW_URL,
    `/api/v1/batches/${batchId}/decisions`,
    {
      method: "POST",
      token: state.token,
      body: JSON.stringify({ decision: "approve", reason: "state ok" }),
    },
  );
  if (!stateRes.ok) {
    throw new Error(`state decide: ${stateRes.status} ${await stateRes.text()}`);
  }
}

export async function getBatchRow(batchId: string): Promise<{
  id: string;
  status: string;
  version: number;
  rule_version_id: string | null;
  candidate_count: number;
  assigned_to: string | null;
}> {
  const sql = postgres(WORKFLOW_DATABASE_URL, { max: 1, connect_timeout: 5 });
  try {
    const rows = await sql<
      Array<{
        id: string;
        status: string;
        version: number;
        rule_version_id: string | null;
        candidate_count: number;
        assigned_to: string | null;
      }>
    >`select id, status, version, rule_version_id, candidate_count, assigned_to from batches where id = ${batchId}`;
    const row = rows[0];
    if (!row) throw new Error(`batch ${batchId} missing`);
    return row;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

export async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function dockerCompose(
  args: string[],
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync("docker", ["compose", ...args], {
    cwd: process.cwd(),
    maxBuffer: 10 * 1024 * 1024,
  });
}

export function makeIssuedEvent(input: {
  certificateNumber?: string;
  candidateId: string;
  phone?: string;
}): {
  eventId: string;
  eventType: "certificate.issued";
  schemaVersion: 1;
  occurredAt: string;
  correlationId: string;
  causationId: null;
  aggregateId: string;
  aggregateVersion: number;
  payload: {
    certificateId: string;
    batchId: string;
    holderId: string;
    issuedAt: string;
  };
} {
  const eventId = randomUUID();
  const certificateId = randomUUID();
  const now = new Date().toISOString();
  // notification parseEventEnvelope requires certificateId UUID;
  // deliveries service uses certificateId as certificate_number.
  void input.certificateNumber;
  return {
    eventId,
    eventType: "certificate.issued",
    schemaVersion: 1,
    occurredAt: now,
    correlationId: randomUUID(),
    causationId: null,
    aggregateId: certificateId,
    aggregateVersion: 1,
    payload: {
      certificateId,
      batchId: randomUUID(),
      holderId: input.phone ?? input.candidateId,
      issuedAt: now,
    },
  };
}

/** URL notification-service can reach for mock-providers webhooks */
export const MOCK_INTERNAL_URL =
  process.env.E2E_MOCK_INTERNAL_URL ?? "http://mock-providers:4010";

export function verifyHmacTimingSafe(
  rawBody: string,
  timestamp: string,
  signature: string,
  secret = WEBHOOK_HMAC_SECRET,
): boolean {
  const match = /^t=(\d+),v1=([0-9a-f]+)$/i.exec(signature);
  if (!match) return false;
  if (match[1] !== timestamp) return false;
  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`)
    .digest("hex");
  return expected.toLowerCase() === match[2]!.toLowerCase();
}

function isTransientPollError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = "code" in err ? String((err as { code?: unknown }).code) : "";
  if (
    code === "CONNECT_TIMEOUT" ||
    code === "ECONNRESET" ||
    code === "ECONNREFUSED" ||
    code === "ETIMEDOUT" ||
    code === "EAI_AGAIN" ||
    code === "57P01" ||
    code === "08006" ||
    code === "08001" ||
    code === "53300"
  ) {
    return true;
  }
  const message = err instanceof Error ? err.message : "";
  if (message === "fetch failed" || message.includes("CONNECT_TIMEOUT")) {
    return true;
  }
  if ("cause" in err) {
    return isTransientPollError((err as { cause?: unknown }).cause);
  }
  return false;
}

export async function pollUntil<T>(
  fn: () => Promise<T | null | undefined | false>,
  opts: { timeoutMs?: number; intervalMs?: number; label?: string } = {},
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const intervalMs = opts.intervalMs ?? 1_000;
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const value = await fn();
      if (value) return value as T;
    } catch (err) {
      if (!isTransientPollError(err)) throw err;
    }
    await sleep(intervalMs);
  }
  throw new Error(`poll timeout: ${opts.label ?? "condition"}`);
}
