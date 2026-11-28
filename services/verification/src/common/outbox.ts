import { randomUUID } from "node:crypto";
import {
  EVENT_TYPES,
  type EventEnvelope,
  type EventType,
} from "@skillpass/contracts";
import { outboxEvents } from "./schema.js";
import type { VerificationDb } from "./db.js";

type Tx = Parameters<Parameters<VerificationDb["transaction"]>[0]>[0];

export async function insertOutboxEvent(
  tx: Tx,
  input: {
    eventType: EventType;
    aggregateId: string;
    aggregateVersion: number;
    correlationId: string;
    payload: EventEnvelope["payload"];
    causationId?: string | null;
  },
): Promise<string> {
  const eventId = randomUUID();
  const envelope = {
    eventId,
    eventType: input.eventType,
    schemaVersion: 1,
    occurredAt: new Date().toISOString(),
    correlationId: input.correlationId,
    causationId: input.causationId ?? null,
    aggregateId: input.aggregateId,
    aggregateVersion: input.aggregateVersion,
    payload: input.payload,
  } as EventEnvelope;

  await tx.insert(outboxEvents).values({
    eventId,
    eventType: input.eventType,
    aggregateId: input.aggregateId,
    correlationId: input.correlationId,
    envelope,
  });

  return eventId;
}

export { EVENT_TYPES };
