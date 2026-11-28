import { z } from "zod";

export const EVENT_TYPES = {
  BATCH_SUBMITTED: "batch.submitted",
  BATCH_DECISION_RECORDED: "batch.decision_recorded",
  BATCH_ESCALATED: "batch.escalated",
  BATCH_APPROVED: "batch.approved",
  CERTIFICATE_ISSUED: "certificate.issued",
  CERTIFICATE_CANCEL_REQUESTED: "certificate.cancel_requested",
  CERTIFICATE_CANCELLED: "certificate.cancelled",
  CERTIFICATE_CORRECTION_APPROVED: "certificate.correction_approved",
  CERTIFICATE_REPLACED: "certificate.replaced",
  PARTNER_WEBHOOK_REQUIRED: "partner.webhook_required",
  DELIVERY_STATUS_UPDATED: "delivery.status_updated",
} as const;

export type EventType = (typeof EVENT_TYPES)[keyof typeof EVENT_TYPES];

const uuid = z.string().uuid();
const isoDateTime = z.string().datetime();

export const BatchSubmittedPayloadSchema = z.object({
  batchId: uuid,
  submittedBy: z.string().min(1),
  districtId: z.string().min(1),
  itemCount: z.number().int().positive(),
});

export const BatchDecisionRecordedPayloadSchema = z.object({
  batchId: uuid,
  decision: z.enum(["approve", "reject", "escalate"]),
  decidedBy: z.string().min(1),
  note: z.string().optional(),
});

export const BatchEscalatedPayloadSchema = z.object({
  batchId: uuid,
  fromLevel: z.string().min(1),
  toLevel: z.string().min(1),
  reason: z.string().min(1),
});

const approvedCandidateSchema = z.object({
  candidateId: z.string().min(1),
  courseId: z.string().min(1),
  candidateName: z.string().min(1),
  candidatePhone: z.string().min(1),
  courseName: z.string().min(1),
  qualifies: z.boolean(),
  overrideReason: z.string().min(1).optional(),
});

export const BatchApprovedPayloadSchema = z.object({
  batchId: uuid,
  approvedBy: z.string().min(1),
  candidates: z.array(approvedCandidateSchema).optional(),
});

export const CertificateIssuedPayloadSchema = z.object({
  certificateId: uuid,
  batchId: uuid,
  holderId: z.string().min(1),
  issuedAt: isoDateTime,
  certificateNumber: z.string().min(1).optional(),
  candidateName: z.string().min(1).optional(),
  courseName: z.string().min(1).optional(),
  phone: z.string().min(1).optional(),
});

export const CertificateCancelRequestedPayloadSchema = z.object({
  certificateId: uuid,
  requestedBy: z.string().min(1),
  reason: z.string().min(1),
  certificateNumber: z.string().min(1).optional(),
});

export const CertificateCancelledPayloadSchema = z.object({
  certificateId: uuid,
  cancelledBy: z.string().min(1),
  reason: z.string().min(1),
  certificateNumber: z.string().min(1).optional(),
  candidateName: z.string().min(1).optional(),
  courseName: z.string().min(1).optional(),
});

export const CertificateCorrectionApprovedPayloadSchema = z.object({
  certificateId: uuid,
  correctionId: uuid,
  approvedBy: z.string().min(1),
  certificateNumber: z.string().min(1).optional(),
  newCandidateName: z.string().min(1).optional(),
});

export const CertificateReplacedPayloadSchema = z.object({
  oldCertificateId: uuid,
  newCertificateId: uuid,
  replacedBy: z.string().min(1),
  certificateNumber: z.string().min(1).optional(),
  replacedByNumber: z.string().min(1).optional(),
  candidateName: z.string().min(1).optional(),
  courseName: z.string().min(1).optional(),
});

export const PartnerWebhookRequiredPayloadSchema = z.object({
  partnerId: z.string().min(1),
  targetUrl: z.string().url(),
  sourceEventId: uuid,
  certificateNumber: z.string().min(1).optional(),
  changeType: z
    .enum(["certificate.cancelled", "certificate.replaced"])
    .optional(),
});

export const DeliveryStatusUpdatedPayloadSchema = z.object({
  deliveryId: uuid,
  certificateId: uuid,
  status: z.enum(["queued", "sent", "delivered", "failed"]),
  channel: z.enum(["sms", "email", "webhook", "postal"]),
});

const envelopeBase = {
  eventId: uuid,
  schemaVersion: z.number().int().positive(),
  occurredAt: isoDateTime,
  correlationId: uuid,
  causationId: uuid.nullable(),
  aggregateId: z.string().min(1),
  aggregateVersion: z.number().int().nonnegative(),
};

export const EventEnvelopeSchema = z.discriminatedUnion("eventType", [
  z.object({
    ...envelopeBase,
    eventType: z.literal(EVENT_TYPES.BATCH_SUBMITTED),
    payload: BatchSubmittedPayloadSchema,
  }),
  z.object({
    ...envelopeBase,
    eventType: z.literal(EVENT_TYPES.BATCH_DECISION_RECORDED),
    payload: BatchDecisionRecordedPayloadSchema,
  }),
  z.object({
    ...envelopeBase,
    eventType: z.literal(EVENT_TYPES.BATCH_ESCALATED),
    payload: BatchEscalatedPayloadSchema,
  }),
  z.object({
    ...envelopeBase,
    eventType: z.literal(EVENT_TYPES.BATCH_APPROVED),
    payload: BatchApprovedPayloadSchema,
  }),
  z.object({
    ...envelopeBase,
    eventType: z.literal(EVENT_TYPES.CERTIFICATE_ISSUED),
    payload: CertificateIssuedPayloadSchema,
  }),
  z.object({
    ...envelopeBase,
    eventType: z.literal(EVENT_TYPES.CERTIFICATE_CANCEL_REQUESTED),
    payload: CertificateCancelRequestedPayloadSchema,
  }),
  z.object({
    ...envelopeBase,
    eventType: z.literal(EVENT_TYPES.CERTIFICATE_CANCELLED),
    payload: CertificateCancelledPayloadSchema,
  }),
  z.object({
    ...envelopeBase,
    eventType: z.literal(EVENT_TYPES.CERTIFICATE_CORRECTION_APPROVED),
    payload: CertificateCorrectionApprovedPayloadSchema,
  }),
  z.object({
    ...envelopeBase,
    eventType: z.literal(EVENT_TYPES.CERTIFICATE_REPLACED),
    payload: CertificateReplacedPayloadSchema,
  }),
  z.object({
    ...envelopeBase,
    eventType: z.literal(EVENT_TYPES.PARTNER_WEBHOOK_REQUIRED),
    payload: PartnerWebhookRequiredPayloadSchema,
  }),
  z.object({
    ...envelopeBase,
    eventType: z.literal(EVENT_TYPES.DELIVERY_STATUS_UPDATED),
    payload: DeliveryStatusUpdatedPayloadSchema,
  }),
]);

export type EventEnvelope = z.infer<typeof EventEnvelopeSchema>;

export function parseEventEnvelope(input: unknown): EventEnvelope {
  return EventEnvelopeSchema.parse(input);
}
