import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EVENT_TYPES, type EventEnvelope } from "@skillpass/contracts";
import { createVerificationApp, type VerificationApp } from "./app.js";
import {
  PARTNER_ALPHA_KEY,
  PARTNER_BETA_KEY,
} from "./common/config.js";
import { CERTIFICATE_STATUS } from "./common/constants.js";
import { closeDb, getDb } from "./common/db.js";
import { closeRedis, ensureRedisConnected, getRedis } from "./common/redis.js";
import { outboxEvents, processedEvents } from "./common/schema.js";
import type { ReplayableEvent } from "./modules/certificates/events.js";
import { partnerApiKeys, partnerCertLookups } from "./modules/partners/schema.js";
import { hashApiKey } from "./modules/partners/service.js";
import type { IssuanceEventsClient } from "./modules/rebuild/issuance-client.js";

const PUBLIC_DTO_KEYS = [
  "certificateNumber",
  "status",
  "candidateName",
  "courseName",
  "issuedAt",
  "replacedByNumber",
] as const;

describe("verification GATE", () => {
  let harness: VerificationApp;
  let alphaId: string;
  let betaId: string;

  const mockEvents: ReplayableEvent[] = [];
  const issuanceClient: IssuanceEventsClient = {
    async fetchEventsPage(cursor: string | null) {
      const pageSize = 100;
      const offset = cursor ? Number(cursor) : 0;
      const slice = mockEvents.slice(offset, offset + pageSize);
      const next =
        offset + pageSize < mockEvents.length
          ? String(offset + pageSize)
          : null;
      return { events: slice, nextCursor: next };
    },
  };

  beforeAll(async () => {
    await ensureRedisConnected();
    await runMigrationsInline();
    harness = await createVerificationApp({ issuanceClient });
    await harness.repos.partners.upsertPartner({
      partnerName: "partner-alpha",
      keyHash: hashApiKey(PARTNER_ALPHA_KEY),
      webhookUrl: "http://localhost:3005/webhooks/partner-alpha",
      webhookSecret: "alpha-webhook-secret",
      rateLimitPerMin: 10_000,
      active: true,
    });
    await harness.repos.partners.upsertPartner({
      partnerName: "partner-beta",
      keyHash: hashApiKey(PARTNER_BETA_KEY),
      webhookUrl: "http://localhost:3005/webhooks/partner-beta",
      webhookSecret: "beta-webhook-secret",
      rateLimitPerMin: 2,
      active: true,
    });
  });

  beforeEach(async () => {
    const db = getDb();
    const redis = getRedis();
    await db.execute(sql`TRUNCATE TABLE verified_certificates CASCADE`);
    await db.execute(sql`TRUNCATE TABLE partner_cert_lookups CASCADE`);
    await db.execute(sql`TRUNCATE TABLE outbox_events CASCADE`);
    await db.execute(sql`TRUNCATE TABLE processed_events CASCADE`);
    mockEvents.length = 0;

    let cursor = "0";
    do {
      const [next, keys] = await redis.scan(cursor, "MATCH", "cert:*", "COUNT", 200);
      cursor = next;
      if (keys.length > 0) await redis.del(...keys);
    } while (cursor !== "0");

    let rlCursor = "0";
    do {
      const [next, keys] = await redis.scan(
        rlCursor,
        "MATCH",
        "rl:partner:*",
        "COUNT",
        200,
      );
      rlCursor = next;
      if (keys.length > 0) await redis.del(...keys);
    } while (rlCursor !== "0");

    const partners = await db.select().from(partnerApiKeys);
    const alpha = partners.find((p) => p.partnerName === "partner-alpha");
    const beta = partners.find((p) => p.partnerName === "partner-beta");
    if (!alpha || !beta) throw new Error("Partners not seeded");
    alphaId = alpha.id;
    betaId = beta.id;

    await harness.repos.partners.updateRateLimit(alphaId, 10_000);
    await harness.repos.partners.updateRateLimit(betaId, 2);
  });

  afterAll(async () => {
    await harness.repos.partners.upsertPartner({
      partnerName: "partner-alpha",
      keyHash: hashApiKey(PARTNER_ALPHA_KEY),
      webhookUrl:
        process.env.PARTNER_ALPHA_WEBHOOK ??
        "http://mock-providers:4010/partner/partner-alpha/webhook",
      webhookSecret: "alpha-webhook-secret",
      rateLimitPerMin: 60,
      active: true,
    });
    await harness.repos.partners.upsertPartner({
      partnerName: "partner-beta",
      keyHash: hashApiKey(PARTNER_BETA_KEY),
      webhookUrl:
        process.env.PARTNER_BETA_WEBHOOK ??
        "http://mock-providers:4010/partner/partner-beta/webhook",
      webhookSecret: "beta-webhook-secret",
      rateLimitPerMin: 60,
      active: true,
    });
    await closeRedis();
    await closeDb();
  });

  it("GET /health", async () => {
    const res = await request(harness.app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.service).toBe("verification");
  });

  it("Moment #6: public verify works with workflow/issuance stopped (local DB + Redis only)", async () => {
    const certNo = "SP-MOMENT6-001";
    await harness.repos.certificates.upsertIfNewer({
      certificateNumber: certNo,
      candidateName: "Ada Lovelace",
      courseName: "Analytical Engine",
      status: CERTIFICATE_STATUS.ISSUED,
      replacedByNumber: null,
      aggregateVersion: 1,
      issuedAt: new Date("2024-01-15T10:00:00.000Z"),
      updatedAt: new Date(),
    });

    // Prove verify route source does not import issuance/workflow HTTP clients
    const verifyRouteSource = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "modules/certificates/route.ts"),
      "utf8",
    );
    const verifyServiceSource = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "modules/certificates/service.ts"),
      "utf8",
    );
    expect(verifyRouteSource).not.toMatch(/issuance|workflow|fetch\(|http/i);
    expect(verifyServiceSource).not.toMatch(
      /issuance-client|ISSUANCE_INTERNAL|localhost:4002|workflow/i,
    );

    const res = await request(harness.app).get(`/api/v1/verify/${certNo}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      certificateNumber: certNo,
      status: CERTIFICATE_STATUS.ISSUED,
      candidateName: "Ada Lovelace",
      courseName: "Analytical Engine",
      issuedAt: "2024-01-15T10:00:00.000Z",
      replacedByNumber: null,
    });

    // Cache-aside hit
    const cached = await getRedis().get(`cert:${certNo}`);
    expect(cached).toBeTruthy();
    const res2 = await request(harness.app).get(`/api/v1/verify/${certNo}`);
    expect(res2.status).toBe(200);
    expect(res2.body.certificateNumber).toBe(certNo);
  });

  it("Moment #10: 1,000-cert bulk + isolated 429 rate limit per key", async () => {
    const numbers: string[] = [];
    for (let i = 0; i < 1000; i += 1) {
      const certificateNumber = `SP-BULK-${String(i).padStart(4, "0")}`;
      numbers.push(certificateNumber);
      await harness.repos.certificates.upsertIfNewer({
        certificateNumber,
        candidateName: `Candidate ${i}`,
        courseName: "Bulk Course",
        status: CERTIFICATE_STATUS.ISSUED,
        replacedByNumber: null,
        aggregateVersion: 1,
        issuedAt: new Date("2024-06-01T00:00:00.000Z"),
        updatedAt: new Date(),
      });
    }

    const bulk = await request(harness.app)
      .post("/api/v1/partner/verify/bulk")
      .set("X-API-Key", PARTNER_ALPHA_KEY)
      .send({ certificateNumbers: numbers });

    expect(bulk.status).toBe(200);
    expect(bulk.body.results).toHaveLength(1000);
    expect(bulk.body.notFound).toEqual([]);

    const lookups = await getDb()
      .select()
      .from(partnerCertLookups)
      .where(eq(partnerCertLookups.partnerId, alphaId));
    expect(lookups.length).toBe(1000);

    // Beta limited to 2/min — third call => 429; alpha still works
    const betaSample = numbers.slice(0, 5);
    const b1 = await request(harness.app)
      .post("/api/v1/partner/verify/bulk")
      .set("X-API-Key", PARTNER_BETA_KEY)
      .send({ certificateNumbers: betaSample });
    expect(b1.status).toBe(200);

    const b2 = await request(harness.app)
      .post("/api/v1/partner/verify/bulk")
      .set("X-API-Key", PARTNER_BETA_KEY)
      .send({ certificateNumbers: betaSample });
    expect(b2.status).toBe(200);

    const b3 = await request(harness.app)
      .post("/api/v1/partner/verify/bulk")
      .set("X-API-Key", PARTNER_BETA_KEY)
      .send({ certificateNumbers: betaSample });
    expect(b3.status).toBe(429);
    expect(b3.headers["retry-after"]).toBeTruthy();

    const alphaStillOk = await request(harness.app)
      .post("/api/v1/partner/verify/bulk")
      .set("X-API-Key", PARTNER_ALPHA_KEY)
      .send({ certificateNumbers: numbers.slice(0, 10) });
    expect(alphaStillOk.status).toBe(200);
  });

  it("Moment #11: full wipe & rebuild gives identical answers", async () => {
    const certA = "SP-REBUILD-A";
    const certB = "SP-REBUILD-B";

    mockEvents.push(
      makeReplayEvent({
        eventType: EVENT_TYPES.CERTIFICATE_ISSUED,
        aggregateId: certA,
        aggregateVersion: 1,
        payload: {
          certificateNumber: certA,
          candidateName: "Grace Hopper",
          courseName: "COBOL",
          issuedAt: "2024-03-01T12:00:00.000Z",
          phone: "9999999999",
          marks: 99,
        },
      }),
      makeReplayEvent({
        eventType: EVENT_TYPES.CERTIFICATE_ISSUED,
        aggregateId: certB,
        aggregateVersion: 1,
        payload: {
          certificateNumber: certB,
          candidateName: "Alan Turing",
          courseName: "Cryptanalysis",
          issuedAt: "2024-03-02T12:00:00.000Z",
        },
      }),
      makeReplayEvent({
        eventType: EVENT_TYPES.CERTIFICATE_CANCELLED,
        aggregateId: certB,
        aggregateVersion: 2,
        payload: {
          certificateNumber: certB,
          reason: "fraud",
        },
      }),
    );

    for (const event of mockEvents) {
      await harness.services.certificates.replayEvent(event);
    }

    const beforeA = await request(harness.app).get(`/api/v1/verify/${certA}`);
    const beforeB = await request(harness.app).get(`/api/v1/verify/${certB}`);
    expect(beforeA.status).toBe(200);
    expect(beforeB.status).toBe(200);
    expect(beforeB.body.status).toBe(CERTIFICATE_STATUS.CANCELLED);

    const rebuild = await request(harness.app).post("/internal/rebuild");
    expect(rebuild.status).toBe(200);
    expect(rebuild.body.replayed).toBe(3);

    const afterA = await request(harness.app).get(`/api/v1/verify/${certA}`);
    const afterB = await request(harness.app).get(`/api/v1/verify/${certB}`);
    expect(afterA.body).toEqual(beforeA.body);
    expect(afterB.body).toEqual(beforeB.body);
  });

  it("Invariant #4: version-gated upsert ignores stale events", async () => {
    const certNo = "SP-INV4-001";
    const db = getDb();

    await db.transaction(async (tx) => {
      await harness.services.certificates.handleLifecycleEvent(
        makeEnvelope({
          eventType: EVENT_TYPES.CERTIFICATE_ISSUED,
          aggregateId: certNo,
          aggregateVersion: 5,
          payload: {
            certificateId: randomUUID(),
            batchId: randomUUID(),
            holderId: "holder-v5",
            issuedAt: "2024-04-01T00:00:00.000Z",
            candidateName: "Version Five",
            courseName: "Versioning",
          },
        }),
        tx,
      );
    });

    await db.transaction(async (tx) => {
      await harness.services.certificates.handleLifecycleEvent(
        makeEnvelope({
          eventType: EVENT_TYPES.CERTIFICATE_ISSUED,
          aggregateId: certNo,
          aggregateVersion: 3,
          payload: {
            certificateId: randomUUID(),
            batchId: randomUUID(),
            holderId: "holder-v3",
            issuedAt: "2024-04-01T00:00:00.000Z",
            candidateName: "Stale Three",
            courseName: "Should Not Win",
          },
        }),
        tx,
      );
    });

    const row = await harness.repos.certificates.findByNumber(certNo);
    expect(row?.aggregateVersion).toBe(5);
    expect(row?.candidateName).toBe("Version Five");
    expect(row?.courseName).toBe("Versioning");
  });

  it("Invariant #6: public DTO strips PII; unauthorized partner blocked", async () => {
    const certNo = "SP-INV6-001";
    await harness.repos.certificates.upsertIfNewer({
      certificateNumber: certNo,
      candidateName: "Public Person",
      courseName: "Privacy 101",
      status: CERTIFICATE_STATUS.ISSUED,
      replacedByNumber: null,
      aggregateVersion: 1,
      issuedAt: new Date("2024-05-01T00:00:00.000Z"),
      updatedAt: new Date(),
    });

    // Seed a cache entry that wrongly includes PII — public mapper path must not leak
    await getRedis().set(
      `cert:${certNo}-poison`,
      JSON.stringify({ phone: "111", marks: 100 }),
      "EX",
      10,
    );

    const res = await request(harness.app).get(`/api/v1/verify/${certNo}`);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual([...PUBLIC_DTO_KEYS].sort());
    expect(res.body).not.toHaveProperty("phone");
    expect(res.body).not.toHaveProperty("marks");
    expect(res.body).not.toHaveProperty("holderId");

    const denied = await request(harness.app)
      .post("/api/v1/partner/verify/bulk")
      .set("X-API-Key", "totally-wrong-key")
      .send({ certificateNumbers: [certNo] });
    expect(denied.status).toBe(403);

    const missing = await request(harness.app)
      .post("/api/v1/partner/verify/bulk")
      .send({ certificateNumbers: [certNo] });
    expect(missing.status).toBe(403);
  });

  it("AUDIT: cancel/replace DEL redis + partner.webhook_required outbox", async () => {
    const certNo = "SP-AUDIT-001";
    const db = getDb();
    const redis = getRedis();

    await harness.repos.certificates.upsertIfNewer({
      certificateNumber: certNo,
      candidateName: "Cache Me",
      courseName: "Redis",
      status: CERTIFICATE_STATUS.ISSUED,
      replacedByNumber: null,
      aggregateVersion: 1,
      issuedAt: new Date("2024-07-01T00:00:00.000Z"),
      updatedAt: new Date(),
    });
    await request(harness.app).get(`/api/v1/verify/${certNo}`);
    expect(await redis.get(`cert:${certNo}`)).toBeTruthy();

    await harness.repos.partners.upsertLookups(alphaId, [certNo]);

    const cancelEvent = makeEnvelope({
      eventType: EVENT_TYPES.CERTIFICATE_CANCELLED,
      aggregateId: certNo,
      aggregateVersion: 2,
      payload: {
        certificateId: randomUUID(),
        cancelledBy: "officer-1",
        reason: "error",
      },
    });

    let applied = false;
    await db.transaction(async (tx) => {
      await tx.insert(processedEvents).values({ eventId: cancelEvent.eventId });
      applied = await harness.services.certificates.handleLifecycleEvent(
        cancelEvent,
        tx,
      );
    });
    expect(applied).toBe(true);
    await harness.services.certificates.afterConsumerApply(certNo, applied);

    expect(await redis.get(`cert:${certNo}`)).toBeNull();

    const outbox = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.eventType, EVENT_TYPES.PARTNER_WEBHOOK_REQUIRED));
    expect(outbox.length).toBeGreaterThanOrEqual(1);
    const envelope = outbox[0]!.envelope;
    expect(envelope.payload).toMatchObject({
      partnerId: alphaId,
      sourceEventId: cancelEvent.eventId,
    });
    expect(
      (envelope.payload as { targetUrl: string }).targetUrl,
    ).toContain("partner-alpha");

    // Replace also DELs
    await redis.set(
      `cert:${certNo}`,
      JSON.stringify({ certificateNumber: certNo }),
      "EX",
      60,
    );
    const replaceEvent = makeEnvelope({
      eventType: EVENT_TYPES.CERTIFICATE_REPLACED,
      aggregateId: certNo,
      aggregateVersion: 3,
      payload: {
        oldCertificateId: certNo,
        newCertificateId: "SP-AUDIT-002",
        replacedBy: "officer-2",
      },
    });
    await db.transaction(async (tx) => {
      await tx.insert(processedEvents).values({ eventId: replaceEvent.eventId });
      applied = await harness.services.certificates.handleLifecycleEvent(
        replaceEvent,
        tx,
      );
    });
    await harness.services.certificates.afterConsumerApply(certNo, applied);
    expect(await redis.get(`cert:${certNo}`)).toBeNull();

    const row = await harness.repos.certificates.findByNumber(certNo);
    expect(row?.status).toBe(CERTIFICATE_STATUS.REPLACED);
    expect(row?.replacedByNumber).toBe("SP-AUDIT-002");
  });
});

async function runMigrationsInline(): Promise<void> {
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const { migrate } = await import("drizzle-orm/postgres-js/migrator");
  const postgres = (await import("postgres")).default;
  const { VERIFICATION_DATABASE_URL } = await import("./common/config.js");
  const migrationsFolder = join(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "drizzle",
  );
  const sqlClient = postgres(VERIFICATION_DATABASE_URL, { max: 1 });
  const db = drizzle(sqlClient);
  await migrate(db, { migrationsFolder });
  await sqlClient.end({ timeout: 5 });
}

function makeReplayEvent(input: {
  eventType: string;
  aggregateId: string;
  aggregateVersion: number;
  payload: Record<string, unknown>;
}): ReplayableEvent {
  return {
    eventId: randomUUID(),
    eventType: input.eventType,
    schemaVersion: 1,
    occurredAt: new Date().toISOString(),
    correlationId: randomUUID(),
    causationId: null,
    aggregateId: input.aggregateId,
    aggregateVersion: input.aggregateVersion,
    payload: input.payload,
  };
}

function makeEnvelope(input: {
  eventType: EventEnvelope["eventType"];
  aggregateId: string;
  aggregateVersion: number;
  payload: Record<string, unknown>;
}): EventEnvelope {
  return {
    eventId: randomUUID(),
    eventType: input.eventType,
    schemaVersion: 1,
    occurredAt: new Date().toISOString(),
    correlationId: randomUUID(),
    causationId: null,
    aggregateId: input.aggregateId,
    aggregateVersion: input.aggregateVersion,
    payload: input.payload,
  } as EventEnvelope;
}
