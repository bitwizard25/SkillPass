import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { EVENT_TYPES, type EventEnvelope } from "@skillpass/contracts";
import { createMockProvidersApp } from "../../mock-providers/src/app.js";
import { resetChaos } from "../../mock-providers/src/common/chaos.js";
import { createNotificationApp } from "./app.js";
import {
  DELIVERY_STATUS,
  WEBHOOK_STATUS,
} from "./common/constants.js";
import { closeDb, getDb, getSql } from "./common/db.js";
import { verifyWebhookSignature } from "./common/hmac.js";
import {
  certificateDeliveries,
  outboxEvents,
  processedEvents,
  webhookDeliveries,
} from "./common/schema.js";

const MOCK_PORT = 4010;
const MOCK_BASE = `http://127.0.0.1:${MOCK_PORT}`;

process.env.NOTIFICATION_PORT = "4004";
process.env.MOCK_PROVIDERS_URL = MOCK_BASE;
process.env.WHATSAPP_URL = `${MOCK_BASE}/whatsapp/send`;
process.env.SMS_URL = `${MOCK_BASE}/sms/send`;
process.env.WEBHOOK_RETRY_BASE_MS = "50";
process.env.DELIVERY_RETRY_BASE_MS = "10";
process.env.WEBHOOK_HMAC_SECRET = "skillpass-webhook-dev-secret";

describe("notification GATE", () => {
  let mockServer: Server;
  const { services } = createNotificationApp();
  const db = getDb();

  beforeAll(async () => {
    await applySchema();
    mockServer = await listenMock();
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      mockServer.close((err) => (err ? reject(err) : resolve()));
    });
    await closeDb();
  });

  beforeEach(async () => {
    resetChaos();
    await fetch(`${MOCK_BASE}/chaos/reset`, { method: "POST" });
    await wipeTables();
  });

  it("Moment #4: WhatsApp offline -> SMS delivers exactly once", async () => {
    await fetch(`${MOCK_BASE}/chaos/config`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ whatsappOffline: true }),
    });

    const event = issuedEvent("+919876543210");

    await services.deliveries.handleCertificateIssued(event);
    await services.deliveries.handleCertificateIssued(event);

    const deliveryRows = await db.select().from(certificateDeliveries);
    expect(deliveryRows).toHaveLength(1);
    expect(deliveryRows[0]!.status).toBe(DELIVERY_STATUS.DELIVERED);
    expect(deliveryRows[0]!.channel).toBe("SMS");

    const logsRes = await fetch(`${MOCK_BASE}/chaos/logs`);
    const logsJson = (await logsRes.json()) as {
      logs: Array<{ path: string; outcome: string }>;
    };
    const smsLogs = logsJson.logs.filter((l) => l.path === "/sms/send");
    const waLogs = logsJson.logs.filter((l) => l.path === "/whatsapp/send");

    expect(waLogs.length).toBeGreaterThanOrEqual(1);
    expect(waLogs.every((l) => l.outcome === "offline")).toBe(true);
    expect(smsLogs).toHaveLength(1);
    expect(smsLogs[0]!.outcome).toBe("ok");

    const processed = await db
      .select()
      .from(processedEvents)
      .where(eq(processedEvents.eventId, event.eventId));
    expect(processed).toHaveLength(1);

    const outbox = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.eventType, EVENT_TYPES.DELIVERY_STATUS_UPDATED));
    expect(outbox.length).toBeGreaterThanOrEqual(1);
    const payload = outbox[0]!.envelope.payload as {
      status: string;
      channel: string;
    };
    expect(payload.status).toBe("delivered");
    expect(payload.channel).toBe("sms");
  });

  it("Moment #7: partner offline -> online -> valid HMAC cancellation webhook", async () => {
    const partnerId = "partner-acme";
    const targetUrl = `${MOCK_BASE}/partner/${partnerId}/webhook`;

    await fetch(`${MOCK_BASE}/chaos/config`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        partnerOffline: { [partnerId]: true },
      }),
    });

    const event = webhookRequiredEvent(partnerId, targetUrl);
    const deliveryId = await services.webhooks.handlePartnerWebhookRequired(event);
    expect(deliveryId).toBeTruthy();

    let row = await db
      .select()
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.id, deliveryId!));
    expect(row[0]!.status).toBe(WEBHOOK_STATUS.RETRYING);

    await fetch(`${MOCK_BASE}/chaos/config`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        partnerOffline: { [partnerId]: false },
      }),
    });

    await db
      .update(webhookDeliveries)
      .set({ nextRetryAt: new Date(Date.now() - 1_000) })
      .where(eq(webhookDeliveries.id, deliveryId!));

    const deliveredCount = await services.webhooks.processDueRetries(
      event.correlationId,
    );
    expect(deliveredCount).toBe(1);

    row = await db
      .select()
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.id, deliveryId!));
    expect(row[0]!.status).toBe(WEBHOOK_STATUS.DELIVERED);

    const logsRes = await fetch(`${MOCK_BASE}/chaos/logs`);
    const logsJson = (await logsRes.json()) as {
      logs: Array<{
        path: string;
        outcome: string;
        body: unknown;
        rawBody?: string;
        headers: Record<string, string | string[] | undefined>;
      }>;
    };
    const webhookLogs = logsJson.logs.filter(
      (l) => l.path === `/partner/${partnerId}/webhook`,
    );
    expect(webhookLogs.length).toBeGreaterThanOrEqual(2);
    const success = webhookLogs.find((l) => l.outcome === "ok");
    expect(success).toBeTruthy();
    expect(success!.rawBody).toBeTruthy();

    const tsHeader = headerValue(success!.headers["x-skillpass-timestamp"]);
    const sigHeader = headerValue(success!.headers["x-skillpass-signature"]);
    const verified = verifyWebhookSignature({
      rawBody: success!.rawBody!,
      timestampHeader: tsHeader,
      signatureHeader: sigHeader,
      secret: "skillpass-webhook-dev-secret",
    });
    expect(verified).toEqual({ ok: true });

    const body = success!.body as { type?: string };
    expect(body.type).toBe("certificate.cancelled");
  });
});

function headerValue(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

function issuedEvent(phone: string): EventEnvelope {
  const certificateId = randomUUID();
  return {
    eventId: randomUUID(),
    eventType: EVENT_TYPES.CERTIFICATE_ISSUED,
    schemaVersion: 1,
    occurredAt: new Date().toISOString(),
    correlationId: randomUUID(),
    causationId: null,
    aggregateId: certificateId,
    aggregateVersion: 1,
    payload: {
      certificateId,
      batchId: randomUUID(),
      holderId: phone,
      issuedAt: new Date().toISOString(),
    },
  };
}

function webhookRequiredEvent(
  partnerId: string,
  targetUrl: string,
): EventEnvelope {
  const certificateNumber = randomUUID();
  return {
    eventId: randomUUID(),
    eventType: EVENT_TYPES.PARTNER_WEBHOOK_REQUIRED,
    schemaVersion: 1,
    occurredAt: new Date().toISOString(),
    correlationId: randomUUID(),
    causationId: null,
    aggregateId: certificateNumber,
    aggregateVersion: 1,
    payload: {
      partnerId,
      targetUrl,
      sourceEventId: randomUUID(),
    },
  };
}

async function listenMock(): Promise<Server> {
  const app = createMockProvidersApp();
  const server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.listen(MOCK_PORT, "127.0.0.1", () => resolve());
    server.on("error", reject);
  });
  return server;
}

async function applySchema(): Promise<void> {
  const sql = getSql();
  await sql`
    CREATE TABLE IF NOT EXISTS certificate_deliveries (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      certificate_number text NOT NULL,
      candidate_id text NOT NULL,
      phone text NOT NULL,
      channel text,
      status text NOT NULL,
      attempts integer DEFAULT 0 NOT NULL,
      last_error text,
      updated_at timestamptz DEFAULT now() NOT NULL
    )
  `;
  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS certificate_deliveries_cert_candidate_uidx
      ON certificate_deliveries (certificate_number, candidate_id)
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS webhook_deliveries (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      partner_id text NOT NULL,
      certificate_number text NOT NULL,
      webhook_url text NOT NULL,
      payload_jsonb jsonb NOT NULL,
      status text NOT NULL,
      attempts integer DEFAULT 0 NOT NULL,
      next_retry_at timestamptz,
      last_error text
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS outbox_events (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      event_id text NOT NULL UNIQUE,
      event_type text NOT NULL,
      aggregate_id text NOT NULL,
      correlation_id text NOT NULL,
      envelope jsonb NOT NULL,
      created_at timestamptz DEFAULT now() NOT NULL,
      published_at timestamptz
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS processed_events (
      event_id text PRIMARY KEY NOT NULL,
      processed_at timestamptz DEFAULT now() NOT NULL
    )
  `;
}

async function wipeTables(): Promise<void> {
  const sql = getSql();
  await sql`TRUNCATE certificate_deliveries, webhook_deliveries, outbox_events, processed_events`;
}
