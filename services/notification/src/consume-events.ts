import type { Channel, ConsumeMessage } from "amqplib";
import {
  bindDurableQueue,
  createLogger,
  EVENT_TYPES,
  parseEventEnvelope,
} from "@skillpass/contracts";
import {
  NOTIFICATION_ISSUED_QUEUE,
  NOTIFICATION_WEBHOOK_QUEUE,
} from "./common/config.js";
import type { DeliveriesService } from "./modules/deliveries/service.js";
import type { WebhooksService } from "./modules/webhooks/service.js";

const logger = createLogger({ name: "notification.consumer" });

export async function startNotificationConsumers(options: {
  channel: Channel;
  deliveries: DeliveriesService;
  webhooks: WebhooksService;
}): Promise<() => Promise<void>> {
  const { channel, deliveries, webhooks } = options;

  await bindDurableQueue(channel, {
    queue: NOTIFICATION_ISSUED_QUEUE,
    routingKeys: [EVENT_TYPES.CERTIFICATE_ISSUED],
    prefetch: 8,
  });
  await bindDurableQueue(channel, {
    queue: NOTIFICATION_WEBHOOK_QUEUE,
    routingKeys: [EVENT_TYPES.PARTNER_WEBHOOK_REQUIRED],
    prefetch: 4,
  });

  const issued = await channel.consume(
    NOTIFICATION_ISSUED_QUEUE,
    async (message: ConsumeMessage | null) => {
      if (!message) return;
      try {
        const event = parseEventEnvelope(
          JSON.parse(message.content.toString()) as unknown,
        );
        await deliveries.handleCertificateIssued(event);
        channel.ack(message);
      } catch (err: unknown) {
        logger.error({ err }, "certificate.issued delivery failed");
        channel.nack(message, false, false);
      }
    },
  );

  const hooks = await channel.consume(
    NOTIFICATION_WEBHOOK_QUEUE,
    async (message: ConsumeMessage | null) => {
      if (!message) return;
      try {
        const event = parseEventEnvelope(
          JSON.parse(message.content.toString()) as unknown,
        );
        await webhooks.handlePartnerWebhookRequired(event);
        channel.ack(message);
      } catch (err: unknown) {
        logger.error({ err }, "partner webhook consume failed");
        channel.nack(message, false, false);
      }
    },
  );

  return async () => {
    await channel.cancel(issued.consumerTag);
    await channel.cancel(hooks.consumerTag);
  };
}
