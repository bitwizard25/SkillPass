import { randomUUID } from "node:crypto";
import amqp from "amqplib";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EVENT_TYPES, type EventEnvelope } from "./events.js";
import {
  createOutboxEventsTable,
  createProcessedEventsTable,
  OutboxPoller,
} from "./outbox.js";
import {
  assertSkillPassTopology,
  bindDurableQueue,
  createIdempotentConsumer,
} from "./rabbitmq.js";

const DATABASE_URL =
  process.env.WORKFLOW_DATABASE_URL ??
  "postgresql://skillpass:skillpass@localhost:5432/workflow_db";
const RABBITMQ_URL =
  process.env.RABBITMQ_URL ?? "amqp://skillpass:skillpass@localhost:5672";

const outboxEvents = createOutboxEventsTable();
const processedEvents = createProcessedEventsTable();

describe("live outbox + idempotent consumer", () => {
  const sql = postgres(DATABASE_URL, { max: 5 });
  const db = drizzle(sql);
  let connection: amqp.ChannelModel;
  let channel: amqp.ConfirmChannel;
  const queueName = `skillpass.contracts.test.${randomUUID()}`;

  beforeAll(async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS outbox_events (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        event_id text NOT NULL UNIQUE,
        event_type text NOT NULL,
        aggregate_id text NOT NULL,
        correlation_id text NOT NULL,
        envelope jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        published_at timestamptz
      )
    `;
    await sql`
      CREATE TABLE IF NOT EXISTS processed_events (
        event_id text PRIMARY KEY,
        processed_at timestamptz NOT NULL DEFAULT now()
      )
    `;
    await sql`DELETE FROM outbox_events`;
    await sql`DELETE FROM processed_events`;

    connection = await amqp.connect(RABBITMQ_URL);
    channel = await connection.createConfirmChannel();
    await assertSkillPassTopology(channel);
    await bindDurableQueue(channel, {
      queue: queueName,
      routingKeys: ["batch.#", "certificate.#", "partner.#", "delivery.#"],
    });
    await channel.purgeQueue(queueName);
  });

  afterAll(async () => {
    try {
      await channel.deleteQueue(queueName);
    } catch {
      // ignore cleanup failures
    }
    await channel.close();
    await connection.close();
    await sql.end({ timeout: 5 });
  });

  it("publishes unpublished outbox rows via FOR UPDATE SKIP LOCKED", async () => {
    const capturedSql: string[] = [];
    const loggingDb = drizzle(sql, {
      logger: {
        logQuery(query) {
          capturedSql.push(query);
        },
      },
    });

    const envelope: EventEnvelope = {
      eventId: randomUUID(),
      eventType: EVENT_TYPES.BATCH_SUBMITTED,
      schemaVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: randomUUID(),
      causationId: null,
      aggregateId: randomUUID(),
      aggregateVersion: 1,
      payload: {
        batchId: randomUUID(),
        submittedBy: "officer-1",
        districtId: "district-north",
        itemCount: 3,
      },
    };

    await loggingDb.insert(outboxEvents).values({
      eventId: envelope.eventId,
      eventType: envelope.eventType,
      aggregateId: envelope.aggregateId,
      correlationId: envelope.correlationId,
      envelope,
    });

    const received = new Promise<EventEnvelope>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("timed out waiting for published event")),
        15_000,
      );
      void channel.consume(queueName, (msg) => {
        if (!msg) return;
        clearTimeout(timer);
        channel.ack(msg);
        resolve(JSON.parse(msg.content.toString()) as EventEnvelope);
      });
    });

    const poller = new OutboxPoller({
      db: loggingDb,
      outboxTable: outboxEvents,
      channel,
    });

    const publishedCount = await poller.pollOnce();
    expect(publishedCount).toBeGreaterThanOrEqual(1);
    expect(
      capturedSql.some((q) => /for update skip locked/i.test(q)),
    ).toBe(true);

    const message = await received;
    expect(message.eventId).toBe(envelope.eventId);

    const published = await sql<{ published_at: Date | null }[]>`
      SELECT published_at FROM outbox_events WHERE event_id = ${envelope.eventId}
    `;
    expect(published[0]?.published_at).not.toBeNull();
  });

  it("ignores duplicate eventId inside the same handler transaction", async () => {
    const envelope: EventEnvelope = {
      eventId: randomUUID(),
      eventType: EVENT_TYPES.PARTNER_WEBHOOK_REQUIRED,
      schemaVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: randomUUID(),
      causationId: null,
      aggregateId: randomUUID(),
      aggregateVersion: 1,
      payload: {
        partnerId: "partner-a",
        targetUrl: "https://example.test/webhook",
        sourceEventId: randomUUID(),
      },
    };

    const mutations: string[] = [];
    const consume = createIdempotentConsumer({
      db,
      processedEventsTable: processedEvents,
      handler: async (_tx, event) => {
        mutations.push(event.eventId);
      },
    });

    const msg = {
      content: Buffer.from(JSON.stringify(envelope)),
      fields: {},
      properties: {},
    } as amqp.ConsumeMessage;

    await consume(msg);
    await consume(msg);

    expect(mutations).toEqual([envelope.eventId]);

    const rows = await sql<{ event_id: string }[]>`
      SELECT event_id FROM processed_events WHERE event_id = ${envelope.eventId}
    `;
    expect(rows).toHaveLength(1);
  });

  it("rolls back processed_events when handler mutation fails (same transaction)", async () => {
    const envelope: EventEnvelope = {
      eventId: randomUUID(),
      eventType: EVENT_TYPES.CERTIFICATE_CANCELLED,
      schemaVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: randomUUID(),
      causationId: null,
      aggregateId: randomUUID(),
      aggregateVersion: 2,
      payload: {
        certificateId: randomUUID(),
        cancelledBy: "admin",
        reason: "fraud",
      },
    };

    const consume = createIdempotentConsumer({
      db,
      processedEventsTable: processedEvents,
      handler: async () => {
        throw new Error("handler boom");
      },
    });

    const msg = {
      content: Buffer.from(JSON.stringify(envelope)),
      fields: {},
      properties: {},
    } as amqp.ConsumeMessage;

    await expect(consume(msg)).rejects.toThrow("handler boom");

    const rows = await sql<{ event_id: string }[]>`
      SELECT event_id FROM processed_events WHERE event_id = ${envelope.eventId}
    `;
    expect(rows).toHaveLength(0);
  });
});
