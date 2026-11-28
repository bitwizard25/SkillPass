import type { ConfirmChannel, ConsumeMessage } from "amqplib";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import {
  bindDurableQueue,
  createIdempotentConsumer,
  EVENT_TYPES,
  parseEventEnvelope,
  type EventEnvelope,
} from "@skillpass/contracts";
import { VERIFICATION_QUEUE } from "../../common/config.js";
import type { VerificationDb } from "../../common/db.js";
import { processedEvents } from "../../common/schema.js";
import { toCertificateProjection } from "./events.js";
import type { CertificatesService } from "./service.js";

/**
 * Consumes certificate lifecycle events. Domain writes + processed_events share
 * one transaction (via createIdempotentConsumer). Redis DEL runs immediately
 * after a successful apply, outside the DB transaction.
 */
export async function startCertificateConsumers(options: {
  db: VerificationDb;
  channel: ConfirmChannel;
  certificatesService: CertificatesService;
}): Promise<() => Promise<void>> {
  const { db, channel, certificatesService } = options;

  await bindDurableQueue(channel, {
    queue: VERIFICATION_QUEUE,
    routingKeys: [
      EVENT_TYPES.CERTIFICATE_ISSUED,
      EVENT_TYPES.CERTIFICATE_CANCELLED,
      EVENT_TYPES.CERTIFICATE_REPLACED,
    ],
    prefetch: 10,
  });

  const lastAppliedCert = new Map<string, string>();

  const consume = createIdempotentConsumer({
    db: db as unknown as PostgresJsDatabase,
    processedEventsTable: processedEvents,
    handler: async (tx, event: EventEnvelope) => {
      const applied = await certificatesService.handleLifecycleEvent(
        event,
        tx as Parameters<CertificatesService["handleLifecycleEvent"]>[1],
      );
      const projection = toCertificateProjection(event);
      if (applied && projection) {
        lastAppliedCert.set(event.eventId, projection.certificateNumber);
      }
    },
  });

  const { consumerTag } = await channel.consume(
    VERIFICATION_QUEUE,
    async (message: ConsumeMessage | null) => {
      if (!message) return;
      try {
        const event = parseEventEnvelope(
          JSON.parse(message.content.toString()) as unknown,
        );
        await consume(message);

        const certNo = lastAppliedCert.get(event.eventId);
        if (certNo) {
          await certificatesService.invalidateCache(certNo);
          lastAppliedCert.delete(event.eventId);
        }

        channel.ack(message);
      } catch {
        channel.nack(message, false, false);
      }
    },
    { noAck: false },
  );

  return async () => {
    await channel.cancel(consumerTag);
  };
}
