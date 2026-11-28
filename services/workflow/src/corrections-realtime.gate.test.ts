import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import amqp from "amqplib";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assertSkillPassTopology,
  EVENT_TYPES,
  SKILLPASS_EVENTS_EXCHANGE,
} from "@skillpass/contracts";
import { createWorkflowApp } from "./app.js";
import { RABBITMQ_URL, SEED_PASSWORD } from "./common/config.js";
import { closeDb, getDb, getSql } from "./common/db.js";
import { outboxEvents } from "./common/schema.js";
import { users } from "./modules/auth/schema.js";
import { ensureCorrectionsTables } from "./modules/corrections/ensure-tables.js";
import { certificateIdFromCertNo } from "./modules/corrections/certificate-id.js";
import {
  certificateCancellations,
  corrections,
} from "./modules/corrections/schema.js";
import { auditLogs } from "./modules/approvals/schema.js";
import type { AuthenticatedUser } from "./modules/auth/service.js";

describe("corrections + realtime GATE", () => {
  const { app, services } = createWorkflowApp();
  const db = getDb();

  let stateOfficer: typeof users.$inferSelect;
  let candidate: typeof users.$inferSelect;
  let server: Server;
  let baseUrl: string;
  let authToken: string;
  let sseAbort: AbortController | null = null;

  beforeAll(async () => {
    await ensureCorrectionsTables(getSql());
    await ensureUsersTable();

    const passwordHash = await bcrypt.hash(SEED_PASSWORD, 10);
    stateOfficer = await upsertUser({
      email: "wsb.state.state@skillpass.local",
      name: "WSB State Officer",
      role: "STATE_OFFICER",
      passwordHash,
    });
    candidate = await upsertUser({
      email: "wsb.candidate@skillpass.local",
      name: "WSB Candidate",
      role: "CANDIDATE",
      passwordHash,
      districtId: "district-1",
      centreId: "centre-1",
    });

    await db.delete(certificateCancellations);
    await db.delete(corrections);
    await db
      .delete(outboxEvents)
      .where(eq(outboxEvents.eventType, EVENT_TYPES.CERTIFICATE_CANCEL_REQUESTED));
    await db
      .delete(outboxEvents)
      .where(
        eq(outboxEvents.eventType, EVENT_TYPES.CERTIFICATE_CORRECTION_APPROVED),
      );

    const login = await services.auth.login(
      "wsb.state.state@skillpass.local",
      SEED_PASSWORD,
    );
    authToken = login.token;

    server = createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    sseAbort?.abort();
    sseAbort = null;
    await services.realtime.closeAll();
    if (typeof server.closeAllConnections === "function") {
      server.closeAllConnections();
    }
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await closeDb();
  });

  it("cancel emits certificate.cancel_requested in outbox_events", async () => {
    const certNo = `CERT-CANCEL-${randomUUID().slice(0, 8)}`;
    const certificateId = certificateIdFromCertNo(certNo);
    const actor = toAuthUser(stateOfficer);

    const cancellation = await services.corrections.requestCancel(actor, {
      certNo,
      reason: "Issued in error",
      correlationId: randomUUID(),
    });

    expect(cancellation.certNo).toBe(certNo);
    expect(cancellation.certificateId).toBe(certificateId);

    const events = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.aggregateId, certificateId));
    const cancelEvent = events.find(
      (e) => e.eventType === EVENT_TYPES.CERTIFICATE_CANCEL_REQUESTED,
    );
    expect(cancelEvent).toBeTruthy();
    expect(cancelEvent!.envelope.eventType).toBe(
      EVENT_TYPES.CERTIFICATE_CANCEL_REQUESTED,
    );
    expect(cancelEvent!.envelope.payload).toMatchObject({
      certificateId,
      requestedBy: stateOfficer.id,
      reason: "Issued in error",
    });

    const audits = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityId, certificateId));
    expect(
      audits.some((a) => a.action === "certificate.cancel_requested"),
    ).toBe(true);
  });

  it("correction approve emits certificate.correction_approved in outbox_events", async () => {
    const certNo = `CERT-CORR-${randomUUID().slice(0, 8)}`;
    const certificateId = certificateIdFromCertNo(certNo);

    const submitted = await services.corrections.submitCorrection(
      toAuthUser(candidate),
      {
        certNo,
        certificateId,
        correctedName: "Corrected Name",
        reason: "Name misspelled",
      },
    );
    expect(submitted.status).toBe("PENDING");

    const decided = await services.corrections.decideCorrection(
      toAuthUser(stateOfficer),
      {
        correctionId: submitted.id,
        decision: "approve",
        reason: "Verified against ID",
        correlationId: randomUUID(),
      },
    );
    expect(decided.status).toBe("APPROVED");

    const events = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.aggregateId, certificateId));
    const approvedEvent = events.find(
      (e) => e.eventType === EVENT_TYPES.CERTIFICATE_CORRECTION_APPROVED,
    );
    expect(approvedEvent).toBeTruthy();
    expect(approvedEvent!.envelope.eventType).toBe(
      EVENT_TYPES.CERTIFICATE_CORRECTION_APPROVED,
    );
    expect(approvedEvent!.envelope.payload).toMatchObject({
      certificateId,
      correctionId: submitted.id,
      approvedBy: stateOfficer.id,
    });
  });

  it("SSE client receives a live event from skillpass.events", async () => {
    const abort = new AbortController();
    sseAbort = abort;

    const response = await fetch(`${baseUrl}/api/v1/events/stream`, {
      headers: {
        Authorization: `Bearer ${authToken}`,
        Accept: "text/event-stream",
      },
      signal: abort.signal,
    });
    if (!response.ok || !response.body) {
      abort.abort();
      throw new Error(`SSE connect failed: ${response.status}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      await waitForSseComment(reader, decoder, () => buffer, (next) => {
        buffer = next;
      }, "connected", 10_000);

      const connection = await amqp.connect(RABBITMQ_URL);
      const channel = await connection.createConfirmChannel();
      await assertSkillPassTopology(channel);

      const envelope = {
        eventId: randomUUID(),
        eventType: EVENT_TYPES.CERTIFICATE_ISSUED,
        schemaVersion: 1,
        occurredAt: new Date().toISOString(),
        correlationId: randomUUID(),
        causationId: null,
        aggregateId: randomUUID(),
        aggregateVersion: 1,
        payload: {
          certificateId: randomUUID(),
          batchId: randomUUID(),
          holderId: "holder-1",
          issuedAt: new Date().toISOString(),
        },
      };

      channel.publish(
        SKILLPASS_EVENTS_EXCHANGE,
        EVENT_TYPES.CERTIFICATE_ISSUED,
        Buffer.from(JSON.stringify(envelope)),
        { persistent: true, contentType: "application/json" },
      );
      await channel.waitForConfirms();
      await channel.close();
      await connection.close();

      const event = await waitForSseData(
        reader,
        decoder,
        () => buffer,
        (next) => {
          buffer = next;
        },
        10_000,
        (value) =>
          typeof value === "object" &&
          value !== null &&
          "eventId" in value &&
          value.eventId === envelope.eventId,
      );

      expect(event).toMatchObject({
        eventId: envelope.eventId,
        eventType: EVENT_TYPES.CERTIFICATE_ISSUED,
      });
    } finally {
      abort.abort();
      try {
        await reader.cancel();
      } catch {
        // ignore
      }
      await services.realtime.closeAll();
      sseAbort = null;
    }
  });
});

function toAuthUser(user: typeof users.$inferSelect): AuthenticatedUser {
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

async function upsertUser(input: {
  email: string;
  name: string;
  role: "STATE_OFFICER" | "CANDIDATE";
  passwordHash: string;
  districtId?: string | null;
  centreId?: string | null;
}): Promise<typeof users.$inferSelect> {
  const db = getDb();
  const existing = await db
    .select()
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);
  if (existing[0]) return existing[0];
  const [row] = await db
    .insert(users)
    .values({
      email: input.email,
      name: input.name,
      role: input.role,
      passwordHash: input.passwordHash,
      districtId: input.districtId ?? null,
      centreId: input.centreId ?? null,
    })
    .returning();
  return row!;
}

async function ensureUsersTable(): Promise<void> {
  const sql = getSql();
  await sql`
    CREATE TABLE IF NOT EXISTS users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email text NOT NULL UNIQUE,
      password_hash text NOT NULL,
      role text NOT NULL,
      name text NOT NULL,
      district_id text,
      centre_id text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `;
}

type SseDecoder = {
  decode(input?: Uint8Array, options?: { stream?: boolean }): string;
};

async function readSseChunks(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  decoder: SseDecoder,
  getBuffer: () => string,
  setBuffer: (next: string) => void,
): Promise<string[]> {
  const { done, value } = await reader.read();
  if (done) return [];
  const next = getBuffer() + decoder.decode(value, { stream: true });
  const chunks = next.split("\n\n");
  setBuffer(chunks.pop() ?? "");
  return chunks.filter((chunk) => chunk.length > 0);
}

async function waitForSseComment(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  decoder: SseDecoder,
  getBuffer: () => string,
  setBuffer: (next: string) => void,
  comment: string,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const remaining = deadline - Date.now();
    const chunks = await Promise.race([
      readSseChunks(reader, decoder, getBuffer, setBuffer),
      sleep(remaining).then(() => null),
    ]);
    if (chunks === null) break;
    if (chunks.length === 0) {
      throw new Error("SSE stream ended before connected signal");
    }
    for (const chunk of chunks) {
      if (
        chunk
          .split("\n")
          .some((line) => line === `: ${comment}` || line.startsWith(`: ${comment}`))
      ) {
        return;
      }
    }
  }
  throw new Error(`SSE timed out waiting for : ${comment}`);
}

async function waitForSseData(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  decoder: SseDecoder,
  getBuffer: () => string,
  setBuffer: (next: string) => void,
  timeoutMs: number,
  matches: (value: unknown) => boolean = () => true,
): Promise<unknown> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const remaining = deadline - Date.now();
    const chunks = await Promise.race([
      readSseChunks(reader, decoder, getBuffer, setBuffer),
      sleep(remaining).then(() => null),
    ]);
    if (chunks === null) break;
    if (chunks.length === 0) {
      throw new Error("SSE stream ended without data event");
    }
    for (const chunk of chunks) {
      const dataLine = chunk
        .split("\n")
        .find((line) => line.startsWith("data: "));
      if (!dataLine) continue;
      const parsed: unknown = JSON.parse(dataLine.slice("data: ".length));
      if (matches(parsed)) return parsed;
    }
  }
  throw new Error("SSE timed out waiting for event");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
