import { randomUUID } from "node:crypto";
import {
  EVENT_TYPES,
  type EventEnvelope,
} from "@skillpass/contracts";
import {
  getDeliveryRetryBaseMs,
  getSmsUrl,
  getWhatsappUrl,
  SMS_MAX_ATTEMPTS,
  WHATSAPP_MAX_ATTEMPTS,
} from "../../common/config.js";
import {
  DELIVERY_CHANNEL,
  DELIVERY_STATUS,
  type DeliveryChannel,
} from "../../common/constants.js";
import type { NotificationDb } from "../../common/db.js";
import { insertOutboxEvent } from "../../common/outbox.js";
import { processedEvents } from "../../common/schema.js";
import { DeliveriesRepository } from "./repository.js";

type Tx = Parameters<Parameters<NotificationDb["transaction"]>[0]>[0];
type DeliveryOutboxChannel = "sms" | "postal";

async function sleep(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function postProvider(
  url: string,
  body: { phone: string; message: string },
  correlationId: string,
): Promise<{ ok: boolean; status: number; error?: string }> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-correlation-id": correlationId,
      },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      return { ok: true, status: res.status };
    }
    const text = await res.text();
    return { ok: false, status: res.status, error: text || `HTTP ${res.status}` };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "provider_error";
    return { ok: false, status: 0, error: message };
  }
}

export class DeliveriesService {
  constructor(
    private readonly db: NotificationDb,
    private readonly repo: DeliveriesRepository,
  ) {}

  /**
   * Idempotent entry used by GATE tests and RabbitMQ consumers.
   */
  async handleCertificateIssued(event: EventEnvelope): Promise<void> {
    if (event.eventType !== EVENT_TYPES.CERTIFICATE_ISSUED) {
      return;
    }

    const claimed = await this.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(processedEvents)
        .values({ eventId: event.eventId })
        .onConflictDoNothing()
        .returning({ eventId: processedEvents.eventId });
      return inserted.length > 0;
    });

    if (!claimed) {
      return;
    }

    await this.runDeliveryStateMachine(event);
  }

  async runDeliveryStateMachine(event: EventEnvelope): Promise<void> {
    if (event.eventType !== EVENT_TYPES.CERTIFICATE_ISSUED) {
      return;
    }

    const { certificateId, holderId } = event.payload;
    const certificateNumber = event.payload.certificateNumber ?? certificateId;
    const candidateId = holderId;
    const phone = event.payload.phone ?? holderId;

    let delivery = await this.repo.findByCertAndCandidate(
      certificateNumber,
      candidateId,
    );

    if (!delivery) {
      delivery = await this.repo.insert({
        id: randomUUID(),
        certificateNumber,
        candidateId,
        phone,
        status: DELIVERY_STATUS.PENDING,
        attempts: 0,
      });
    }

    if (delivery.status === DELIVERY_STATUS.DELIVERED) {
      return;
    }

    await this.repo.updateById(delivery.id, {
      status: DELIVERY_STATUS.WHATSAPP_ATTEMPTING,
    });

    const message = `Your SkillPass certificate ${certificateNumber} has been issued.`;

    const waResult = await this.attemptChannel({
      url: getWhatsappUrl(),
      phone,
      message,
      correlationId: event.correlationId,
      maxAttempts: WHATSAPP_MAX_ATTEMPTS,
      channel: DELIVERY_CHANNEL.WHATSAPP,
      deliveryId: delivery.id,
    });

    if (waResult.ok) {
      await this.markDelivered({
        deliveryId: delivery.id,
        certificateId,
        correlationId: event.correlationId,
        causationId: event.eventId,
        channel: DELIVERY_CHANNEL.WHATSAPP,
        outboxChannel: "postal",
        attempts: waResult.attempts,
        aggregateVersion: event.aggregateVersion,
      });
      return;
    }

    await this.repo.updateById(delivery.id, {
      status: DELIVERY_STATUS.SMS_ATTEMPTING,
      lastError: waResult.error ?? null,
    });

    const smsResult = await this.attemptChannel({
      url: getSmsUrl(),
      phone,
      message,
      correlationId: event.correlationId,
      maxAttempts: SMS_MAX_ATTEMPTS,
      channel: DELIVERY_CHANNEL.SMS,
      deliveryId: delivery.id,
    });

    if (smsResult.ok) {
      await this.markDelivered({
        deliveryId: delivery.id,
        certificateId,
        correlationId: event.correlationId,
        causationId: event.eventId,
        channel: DELIVERY_CHANNEL.SMS,
        outboxChannel: "sms",
        attempts: smsResult.attempts,
        aggregateVersion: event.aggregateVersion,
      });
      return;
    }

    await this.repo.updateById(delivery.id, {
      status: DELIVERY_STATUS.DLQ,
      attempts: smsResult.attempts,
      lastError: smsResult.error ?? null,
      channel: DELIVERY_CHANNEL.SMS,
    });

    await this.db.transaction(async (tx: Tx) => {
      await insertOutboxEvent(tx, {
        eventType: EVENT_TYPES.DELIVERY_STATUS_UPDATED,
        aggregateId: certificateId,
        aggregateVersion: event.aggregateVersion,
        correlationId: event.correlationId,
        causationId: event.eventId,
        payload: {
          deliveryId: delivery.id,
          certificateId,
          status: "failed",
          channel: "sms",
        },
      });
    });
  }

  private async attemptChannel(input: {
    url: string;
    phone: string;
    message: string;
    correlationId: string;
    maxAttempts: number;
    channel: DeliveryChannel;
    deliveryId: string;
  }): Promise<{ ok: boolean; attempts: number; error?: string }> {
    let lastError = "unknown";
    let attempts = 0;

    for (let i = 0; i < input.maxAttempts; i += 1) {
      attempts = i + 1;
      if (i > 0) {
        await sleep(getDeliveryRetryBaseMs() * 2 ** (i - 1));
      }

      const result = await postProvider(
        input.url,
        { phone: input.phone, message: input.message },
        input.correlationId,
      );

      await this.repo.updateById(input.deliveryId, {
        attempts,
        channel: input.channel,
        lastError: result.ok ? null : (result.error ?? "send_failed"),
      });

      if (result.ok) {
        return { ok: true, attempts };
      }
      lastError = result.error ?? "send_failed";
    }

    return { ok: false, attempts, error: lastError };
  }

  private async markDelivered(input: {
    deliveryId: string;
    certificateId: string;
    correlationId: string;
    causationId: string;
    channel: DeliveryChannel;
    outboxChannel: DeliveryOutboxChannel;
    attempts: number;
    aggregateVersion: number;
  }): Promise<void> {
    await this.repo.updateById(input.deliveryId, {
      status: DELIVERY_STATUS.DELIVERED,
      channel: input.channel,
      attempts: input.attempts,
      lastError: null,
    });

    await this.db.transaction(async (tx: Tx) => {
      await insertOutboxEvent(tx, {
        eventType: EVENT_TYPES.DELIVERY_STATUS_UPDATED,
        aggregateId: input.certificateId,
        aggregateVersion: input.aggregateVersion,
        correlationId: input.correlationId,
        causationId: input.causationId,
        payload: {
          deliveryId: input.deliveryId,
          certificateId: input.certificateId,
          status: "delivered",
          channel: input.outboxChannel,
        },
      });
    });
  }
}
