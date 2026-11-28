import { randomUUID } from "node:crypto";
import {
  EVENT_TYPES,
  type EventEnvelope,
} from "@skillpass/contracts";
import {
  getWebhookHmacSecret,
  getWebhookRetryBaseMs,
} from "../../common/config.js";
import { WEBHOOK_STATUS } from "../../common/constants.js";
import { signWebhookPayload } from "../../common/hmac.js";
import { insertOutboxEvent } from "../../common/outbox.js";
import { processedEvents } from "../../common/schema.js";
import type { NotificationDb } from "../../common/db.js";
import { WebhooksRepository } from "./repository.js";

const FETCH_TIMEOUT_MS = 5_000;

export class WebhooksService {
  constructor(
    private readonly db: NotificationDb,
    private readonly repo: WebhooksRepository,
  ) {}

  async handlePartnerWebhookRequired(event: EventEnvelope): Promise<string | null> {
    if (event.eventType !== EVENT_TYPES.PARTNER_WEBHOOK_REQUIRED) {
      return null;
    }

    let deliveryId: string | null = null;

    await this.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(processedEvents)
        .values({ eventId: event.eventId })
        .onConflictDoNothing()
        .returning({ eventId: processedEvents.eventId });

      if (inserted.length === 0) {
        return;
      }

      const { partnerId, targetUrl, sourceEventId } = event.payload;
      const certificateNumber =
        event.payload.certificateNumber ?? event.aggregateId;
      const payload: Record<string, unknown> = {
        type: event.payload.changeType ?? "certificate.cancelled",
        partnerId,
        sourceEventId,
        certificateNumber,
        occurredAt: event.occurredAt,
      };

      const delivery = await this.repo.insert(
        {
          id: randomUUID(),
          partnerId,
          certificateNumber,
          webhookUrl: targetUrl,
          payloadJsonb: payload,
          status: WEBHOOK_STATUS.PENDING,
          attempts: 0,
        },
        tx,
      );
      deliveryId = delivery.id;

      await insertOutboxEvent(tx, {
        eventType: EVENT_TYPES.DELIVERY_STATUS_UPDATED,
        aggregateId: certificateNumber,
        aggregateVersion: event.aggregateVersion,
        correlationId: event.correlationId,
        causationId: event.eventId,
        payload: {
          deliveryId: delivery.id,
          certificateId: sourceEventId,
          status: "queued",
          channel: "webhook",
        },
      });
    });

    if (deliveryId) {
      await this.attemptDelivery(deliveryId, event.correlationId);
    }

    return deliveryId;
  }

  async attemptDelivery(
    deliveryId: string,
    correlationId: string,
  ): Promise<boolean> {
    const delivery = await this.repo.findById(deliveryId);
    if (!delivery) return false;
    if (delivery.status === WEBHOOK_STATUS.DELIVERED) return true;

    const rawBody = JSON.stringify(delivery.payloadJsonb);
    const headers = signWebhookPayload(rawBody, getWebhookHmacSecret());
    const nextAttempts = delivery.attempts + 1;

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      const res = await fetch(delivery.webhookUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-correlation-id": correlationId,
          "X-SkillPass-Timestamp": headers["X-SkillPass-Timestamp"],
          "X-SkillPass-Signature": headers["X-SkillPass-Signature"],
        },
        body: rawBody,
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (res.status >= 200 && res.status < 300) {
        await this.repo.updateById(deliveryId, {
          status: WEBHOOK_STATUS.DELIVERED,
          attempts: nextAttempts,
          lastError: null,
          nextRetryAt: null,
        });

        const certificateId = String(
          delivery.payloadJsonb["sourceEventId"] ?? delivery.id,
        );

        await this.db.transaction(async (tx) => {
          await insertOutboxEvent(tx, {
            eventType: EVENT_TYPES.DELIVERY_STATUS_UPDATED,
            aggregateId: delivery.certificateNumber,
            aggregateVersion: nextAttempts,
            correlationId,
            payload: {
              deliveryId: delivery.id,
              certificateId,
              status: "delivered",
              channel: "webhook",
            },
          });
        });
        return true;
      }

      const errText = await res.text();
      await this.scheduleRetry(
        deliveryId,
        nextAttempts,
        errText || `HTTP ${res.status}`,
      );
      return false;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "webhook_error";
      await this.scheduleRetry(deliveryId, nextAttempts, message);
      return false;
    }
  }

  async scheduleRetry(
    deliveryId: string,
    attempts: number,
    lastError: string,
  ): Promise<void> {
    const delay = getWebhookRetryBaseMs() * 2 ** Math.max(0, attempts - 1);
    const nextRetryAt = new Date(Date.now() + delay);
    await this.repo.updateById(deliveryId, {
      status: WEBHOOK_STATUS.RETRYING,
      attempts,
      lastError,
      nextRetryAt,
    });
  }

  async processDueRetries(correlationId?: string): Promise<number> {
    const corr = correlationId ?? randomUUID();
    const due = await this.repo.listDueRetries();
    let delivered = 0;
    for (const row of due) {
      const ok = await this.attemptDelivery(row.id, corr);
      if (ok) delivered += 1;
    }
    return delivered;
  }
}
