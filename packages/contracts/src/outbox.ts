import type { ConfirmChannel } from "amqplib";
import { eq, isNull, type InferInsertModel, type InferSelectModel } from "drizzle-orm";
import { jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type { EventEnvelope } from "./events.js";
import { createLogger, type Logger } from "./logger.js";

export const SKILLPASS_EVENTS_EXCHANGE = "skillpass.events";

export function createOutboxEventsTable(tableName = "outbox_events") {
  return pgTable(tableName, {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: text("event_id").notNull().unique(),
    eventType: text("event_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    correlationId: text("correlation_id").notNull(),
    envelope: jsonb("envelope").$type<EventEnvelope>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  });
}

export function createProcessedEventsTable(tableName = "processed_events") {
  return pgTable(tableName, {
    eventId: text("event_id").primaryKey(),
    processedAt: timestamp("processed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  });
}

export type OutboxEventsTable = ReturnType<typeof createOutboxEventsTable>;
export type ProcessedEventsTable = ReturnType<typeof createProcessedEventsTable>;
export type OutboxEventRow = InferSelectModel<OutboxEventsTable>;
export type OutboxEventInsert = InferInsertModel<OutboxEventsTable>;
export type ProcessedEventRow = InferSelectModel<ProcessedEventsTable>;

export type OutboxPollerDb = PostgresJsDatabase;

export type OutboxPollerOptions = {
  db: OutboxPollerDb;
  outboxTable: OutboxEventsTable;
  channel: ConfirmChannel;
  exchange?: string;
  batchSize?: number;
  pollIntervalMs?: number;
  logger?: Logger;
};

const DEFAULT_BATCH_SIZE = 50;
const DEFAULT_POLL_INTERVAL_MS = 1000;

export class OutboxPoller {
  private readonly db: OutboxPollerDb;
  private readonly outboxTable: OutboxEventsTable;
  private readonly channel: ConfirmChannel;
  private readonly exchange: string;
  private readonly batchSize: number;
  private readonly pollIntervalMs: number;
  private readonly logger: Logger;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(options: OutboxPollerOptions) {
    this.db = options.db;
    this.outboxTable = options.outboxTable;
    this.channel = options.channel;
    this.exchange = options.exchange ?? SKILLPASS_EVENTS_EXCHANGE;
    this.batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.logger = options.logger ?? createLogger({ name: "outbox-poller" });
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.pollOnce().catch((err: unknown) => {
        this.logger.error({ err }, "outbox poll failed");
      });
    }, this.pollIntervalMs);
  }

  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    while (this.running) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  async pollOnce(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      return await this.db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(this.outboxTable)
          .where(isNull(this.outboxTable.publishedAt))
          .orderBy(this.outboxTable.createdAt)
          .limit(this.batchSize)
          .for("update", { skipLocked: true });

        if (rows.length === 0) return 0;

        for (const row of rows) {
          await this.publishWithConfirm(row);
          await tx
            .update(this.outboxTable)
            .set({ publishedAt: new Date() })
            .where(eq(this.outboxTable.eventId, row.eventId));
        }

        return rows.length;
      });
    } finally {
      this.running = false;
    }
  }

  private async publishWithConfirm(row: OutboxEventRow): Promise<void> {
    const body = Buffer.from(JSON.stringify(row.envelope));
    const ok = this.channel.publish(this.exchange, row.eventType, body, {
      persistent: true,
      contentType: "application/json",
      messageId: row.eventId,
      correlationId: row.correlationId,
      type: row.eventType,
      headers: {
        "x-correlation-id": row.correlationId,
      },
    });

    if (!ok) {
      await new Promise<void>((resolve) => this.channel.once("drain", resolve));
    }

    await this.channel.waitForConfirms();
  }
}
