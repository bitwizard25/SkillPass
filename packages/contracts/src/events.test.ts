import { describe, expect, it } from "vitest";
import {
  EVENT_TYPES,
  EventEnvelopeSchema,
  parseEventEnvelope,
} from "./events.js";

describe("EventEnvelope schema validation", () => {
  const base = {
    eventId: "11111111-1111-4111-8111-111111111111",
    schemaVersion: 1,
    occurredAt: "2026-11-28T06:00:00.000Z",
    correlationId: "22222222-2222-4222-8222-222222222222",
    causationId: null,
    aggregateId: "batch-1",
    aggregateVersion: 1,
  };

  it("accepts batch.submitted with typed payload", () => {
    const envelope = parseEventEnvelope({
      ...base,
      eventType: EVENT_TYPES.BATCH_SUBMITTED,
      payload: {
        batchId: "33333333-3333-4333-8333-333333333333",
        submittedBy: "officer-1",
        districtId: "district-north",
        itemCount: 12,
      },
    });

    expect(envelope).toMatchObject({
      eventType: "batch.submitted",
      payload: { itemCount: 12 },
    });
  });

  it("rejects missing eventId", () => {
    const result = EventEnvelopeSchema.safeParse({
      ...base,
      eventId: undefined,
      eventType: EVENT_TYPES.BATCH_APPROVED,
      payload: {
        batchId: "33333333-3333-4333-8333-333333333333",
        approvedBy: "district-admin",
      },
    });
    expect(result.success).toBe(false);
  });

  it("rejects unknown eventType", () => {
    const result = EventEnvelopeSchema.safeParse({
      ...base,
      eventType: "batch.unknown",
      payload: {},
    });
    expect(result.success).toBe(false);
  });

  it("validates certificate and delivery event payloads", () => {
    expect(
      parseEventEnvelope({
        ...base,
        eventType: EVENT_TYPES.CERTIFICATE_ISSUED,
        payload: {
          certificateId: "44444444-4444-4444-8444-444444444444",
          batchId: "33333333-3333-4333-8333-333333333333",
          holderId: "holder-1",
          issuedAt: "2026-11-28T06:05:00.000Z",
        },
      }).eventType,
    ).toBe("certificate.issued");

    const delivery = parseEventEnvelope({
      ...base,
      eventType: EVENT_TYPES.DELIVERY_STATUS_UPDATED,
      payload: {
        deliveryId: "55555555-5555-4555-8555-555555555555",
        certificateId: "44444444-4444-4444-8444-444444444444",
        status: "delivered",
        channel: "sms",
      },
    });
    expect(delivery).toMatchObject({
      eventType: "delivery.status_updated",
      payload: { status: "delivered" },
    });
  });
});
