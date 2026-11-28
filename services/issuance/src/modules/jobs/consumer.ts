import type { Channel, ConsumeMessage } from "amqplib";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import {
  bindDurableQueue,
  createIdempotentConsumer,
  createLogger,
  EVENT_TYPES,
  SKILLPASS_EVENTS_EXCHANGE,
  type EventEnvelope,
} from "@skillpass/contracts";
import { ISSUANCE_QUEUE } from "../../common/config.js";
import type { IssuanceDb } from "../../common/db.js";
import { processedEvents } from "../../common/schema.js";
import type { IssuanceService } from "./service.js";

const logger = createLogger({ name: "issuance.batch-approved" });

export async function startBatchApprovedConsumer(options: {
  db: IssuanceDb;
  channel: Channel;
  issuanceService: IssuanceService;
}): Promise<() => Promise<void>> {
  const { db, channel, issuanceService } = options;

  await bindDurableQueue(channel, {
    queue: ISSUANCE_QUEUE,
    routingKeys: [EVENT_TYPES.BATCH_APPROVED],
    exchange: SKILLPASS_EVENTS_EXCHANGE,
    prefetch: 1,
  });

  const consumeIdempotently = createIdempotentConsumer({
    db: db as unknown as PostgresJsDatabase,
    processedEventsTable: processedEvents,
    handler: async (tx, event: EventEnvelope) => {
      if (event.eventType !== EVENT_TYPES.BATCH_APPROVED) return;
      const incoming = event.payload.candidates ?? [];
      const eligible = incoming.filter(
        (candidate) => candidate.qualifies || Boolean(candidate.overrideReason),
      );
      if (eligible.length > 0) {
        await issuanceService.enqueueCandidates(
          event.payload.batchId,
          eligible.map((candidate) => ({
            candidateId: candidate.candidateId,
            courseId: candidate.courseId,
            candidateName: candidate.candidateName,
            candidatePhone: candidate.candidatePhone,
            courseName: candidate.courseName,
            qualifies: true,
            ...(candidate.overrideReason
              ? { overrideReason: candidate.overrideReason }
              : {}),
          })),
          tx as never,
        );
      }
      await issuanceService.onBatchApproved(event.payload.batchId, tx as never);
    },
  });

  const { consumerTag } = await channel.consume(
    ISSUANCE_QUEUE,
    async (message: ConsumeMessage | null) => {
      if (!message) return;
      try {
        await consumeIdempotently(message);
        const envelope = JSON.parse(message.content.toString()) as EventEnvelope;
        if (envelope.eventType === EVENT_TYPES.BATCH_APPROVED) {
          await issuanceService.processPendingJobs({
            batchId: envelope.payload.batchId,
          });
        }
        channel.ack(message);
      } catch (err: unknown) {
        logger.error({ err }, "batch.approved consumer failed");
        channel.nack(message, false, false);
      }
    },
  );

  return async () => {
    await channel.cancel(consumerTag);
  };
}
