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
import { CANCEL_QUEUE, CORRECTION_QUEUE } from "../../common/config.js";
import type { IssuanceDb } from "../../common/db.js";
import { processedEvents } from "../../common/schema.js";
import type { CertificatesService } from "./service.js";

const cancelLogger = createLogger({ name: "issuance.cancel" });
const correctionLogger = createLogger({ name: "issuance.correction" });

export async function startCancelRequestedConsumer(options: {
  db: IssuanceDb;
  channel: Channel;
  certificatesService: CertificatesService;
}): Promise<() => Promise<void>> {
  const { db, channel, certificatesService } = options;

  await bindDurableQueue(channel, {
    queue: CANCEL_QUEUE,
    routingKeys: [EVENT_TYPES.CERTIFICATE_CANCEL_REQUESTED],
    exchange: SKILLPASS_EVENTS_EXCHANGE,
    prefetch: 1,
  });

  const consumeIdempotently = createIdempotentConsumer({
    db: db as unknown as PostgresJsDatabase,
    processedEventsTable: processedEvents,
    handler: async (tx, event: EventEnvelope) => {
      if (event.eventType !== EVENT_TYPES.CERTIFICATE_CANCEL_REQUESTED) return;
      await certificatesService.cancelFromRequest(
        {
          certificateId: event.payload.certificateId,
          ...(event.payload.certificateNumber
            ? { certificateNumber: event.payload.certificateNumber }
            : {}),
          cancelledBy: event.payload.requestedBy,
          reason: event.payload.reason,
        },
        tx as never,
      );
    },
  });

  const { consumerTag } = await channel.consume(
    CANCEL_QUEUE,
    async (message: ConsumeMessage | null) => {
      if (!message) return;
      try {
        await consumeIdempotently(message);
        channel.ack(message);
      } catch (err: unknown) {
        cancelLogger.error({ err }, "certificate.cancel_requested failed");
        channel.nack(message, false, false);
      }
    },
  );

  return async () => {
    await channel.cancel(consumerTag);
  };
}

export async function startCorrectionApprovedConsumer(options: {
  db: IssuanceDb;
  channel: Channel;
  certificatesService: CertificatesService;
}): Promise<() => Promise<void>> {
  const { db, channel, certificatesService } = options;

  await bindDurableQueue(channel, {
    queue: CORRECTION_QUEUE,
    routingKeys: [EVENT_TYPES.CERTIFICATE_CORRECTION_APPROVED],
    exchange: SKILLPASS_EVENTS_EXCHANGE,
    prefetch: 1,
  });

  const consumeIdempotently = createIdempotentConsumer({
    db: db as unknown as PostgresJsDatabase,
    processedEventsTable: processedEvents,
    handler: async (tx, event: EventEnvelope) => {
      if (event.eventType !== EVENT_TYPES.CERTIFICATE_CORRECTION_APPROVED) {
        return;
      }
      await certificatesService.replaceFromCorrection(
        {
          certificateId: event.payload.certificateId,
          ...(event.payload.certificateNumber
            ? { certificateNumber: event.payload.certificateNumber }
            : {}),
          correctionId: event.payload.correctionId,
          approvedBy: event.payload.approvedBy,
          ...(event.payload.newCandidateName
            ? { newCandidateName: event.payload.newCandidateName }
            : {}),
        },
        tx as never,
      );
    },
  });

  const { consumerTag } = await channel.consume(
    CORRECTION_QUEUE,
    async (message: ConsumeMessage | null) => {
      if (!message) return;
      try {
        await consumeIdempotently(message);
        channel.ack(message);
      } catch (err: unknown) {
        correctionLogger.error(
          { err },
          "certificate.correction_approved failed",
        );
        channel.nack(message, false, false);
      }
    },
  );

  return async () => {
    await channel.cancel(consumerTag);
  };
}
