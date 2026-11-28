import type { Channel, ConfirmChannel, ConsumeMessage } from "amqplib";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { parseEventEnvelope, type EventEnvelope } from "./events.js";
import {
  SKILLPASS_EVENTS_EXCHANGE,
  type ProcessedEventsTable,
} from "./outbox.js";

export const SKILLPASS_DLX = "skillpass.dlx";
export { SKILLPASS_EVENTS_EXCHANGE };

export type AmqpChannel = Channel | ConfirmChannel;

export async function assertSkillPassTopology(channel: AmqpChannel): Promise<void> {
  await channel.assertExchange(SKILLPASS_EVENTS_EXCHANGE, "topic", {
    durable: true,
  });
  await channel.assertExchange(SKILLPASS_DLX, "topic", { durable: true });
}

export type BindDurableQueueOptions = {
  queue: string;
  routingKeys: string[];
  exchange?: string;
  prefetch?: number;
};

/**
 * Declares a durable queue bound to the topic exchange, with dead-letter
 * routing to `skillpass.dlx` using the same routing key.
 */
export async function bindDurableQueue(
  channel: AmqpChannel,
  options: BindDurableQueueOptions,
): Promise<void> {
  const exchange = options.exchange ?? SKILLPASS_EVENTS_EXCHANGE;
  await assertSkillPassTopology(channel);

  await channel.assertQueue(options.queue, {
    durable: true,
    arguments: {
      "x-dead-letter-exchange": SKILLPASS_DLX,
    },
  });

  for (const routingKey of options.routingKeys) {
    await channel.bindQueue(options.queue, exchange, routingKey);
  }

  if (options.prefetch !== undefined) {
    await channel.prefetch(options.prefetch);
  }
}

export type RetryDelayOptions = {
  /** Queue that should eventually re-receive the message. */
  targetQueue: string;
  delayMs: number;
  content: Buffer;
  routingKey: string;
  headers?: Record<string, string | number | boolean | undefined>;
  correlationId?: string;
  messageId?: string;
};

/**
 * Publishes to a per-delay durable retry queue that TTL-expires into DLX,
 * which is bound back to the target queue for redelivery.
 */
export async function publishWithTtlRetry(
  channel: AmqpChannel,
  options: RetryDelayOptions,
): Promise<void> {
  await assertSkillPassTopology(channel);

  const retryQueue = `${options.targetQueue}.retry.${options.delayMs}`;
  await channel.assertQueue(retryQueue, {
    durable: true,
    arguments: {
      "x-message-ttl": options.delayMs,
      "x-dead-letter-exchange": SKILLPASS_DLX,
      "x-dead-letter-routing-key": options.routingKey,
    },
  });

  await channel.bindQueue(
    options.targetQueue,
    SKILLPASS_DLX,
    options.routingKey,
  );

  channel.sendToQueue(retryQueue, options.content, {
    persistent: true,
    correlationId: options.correlationId,
    messageId: options.messageId,
    headers: options.headers,
  });
}

export type IdempotentHandlerTx = {
  insert: PostgresJsDatabase["insert"];
  execute: PostgresJsDatabase["execute"];
  select: PostgresJsDatabase["select"];
  update: PostgresJsDatabase["update"];
  delete: PostgresJsDatabase["delete"];
};

export type IdempotentConsumerOptions = {
  db: PostgresJsDatabase;
  processedEventsTable: ProcessedEventsTable;
  handler: (tx: IdempotentHandlerTx, event: EventEnvelope) => Promise<void>;
};

/**
 * Wraps a domain handler so `processed_events` insert and handler mutations
 * share one `db.transaction`. Duplicate `eventId` rows are ignored.
 */
export function createIdempotentConsumer(options: IdempotentConsumerOptions) {
  const { db, processedEventsTable, handler } = options;

  return async function consumeIdempotently(
    message: ConsumeMessage,
  ): Promise<void> {
    const event = parseEventEnvelope(
      JSON.parse(message.content.toString()) as unknown,
    );

    await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(processedEventsTable)
        .values({ eventId: event.eventId })
        .onConflictDoNothing()
        .returning({ eventId: processedEventsTable.eventId });

      if (inserted.length === 0) {
        return;
      }

      await handler(tx, event);
    });
  };
}
