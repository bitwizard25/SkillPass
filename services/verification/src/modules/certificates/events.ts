import { z } from "zod";
import {
  EVENT_TYPES,
  type EventEnvelope,
} from "@skillpass/contracts";
import {
  CERTIFICATE_STATUS,
  type CertificateStatus,
} from "../../common/constants.js";

const projectionPayloadSchema = z
  .object({
    certificateNumber: z.string().min(1).optional(),
    candidateName: z.string().min(1).optional(),
    courseName: z.string().min(1).optional(),
    holderId: z.string().min(1).optional(),
    issuedAt: z.string().optional(),
    certificateId: z.string().optional(),
    oldCertificateId: z.string().optional(),
    newCertificateId: z.string().optional(),
    replacedByNumber: z.string().optional(),
    phone: z.string().optional(),
    marks: z.union([z.number(), z.string()]).optional(),
  })
  .passthrough();

export type CertificateProjectionInput = {
  certificateNumber: string;
  candidateName: string;
  courseName: string;
  status: CertificateStatus;
  replacedByNumber: string | null;
  aggregateVersion: number;
  issuedAt: Date;
  eventId: string;
  correlationId: string;
  eventType:
    | typeof EVENT_TYPES.CERTIFICATE_ISSUED
    | typeof EVENT_TYPES.CERTIFICATE_CANCELLED
    | typeof EVENT_TYPES.CERTIFICATE_REPLACED;
};

export function isCertificateLifecycleEvent(
  eventType: string,
): eventType is CertificateProjectionInput["eventType"] {
  return (
    eventType === EVENT_TYPES.CERTIFICATE_ISSUED ||
    eventType === EVENT_TYPES.CERTIFICATE_CANCELLED ||
    eventType === EVENT_TYPES.CERTIFICATE_REPLACED
  );
}

function readPayload(payload: unknown): z.infer<typeof projectionPayloadSchema> {
  const parsed = projectionPayloadSchema.safeParse(payload);
  return parsed.success ? parsed.data : {};
}

export function toCertificateProjection(
  event: EventEnvelope | ReplayableEvent,
): CertificateProjectionInput | null {
  if (!isCertificateLifecycleEvent(event.eventType)) return null;

  const payload = readPayload(event.payload);
  const certificateNumber =
    payload.certificateNumber ??
    (typeof event.aggregateId === "string" ? event.aggregateId : null) ??
    payload.certificateId ??
    payload.oldCertificateId;

  if (!certificateNumber) return null;

  let status: CertificateStatus = CERTIFICATE_STATUS.ISSUED;
  let replacedByNumber: string | null = null;

  if (event.eventType === EVENT_TYPES.CERTIFICATE_CANCELLED) {
    status = CERTIFICATE_STATUS.CANCELLED;
  } else if (event.eventType === EVENT_TYPES.CERTIFICATE_REPLACED) {
    status = CERTIFICATE_STATUS.REPLACED;
    replacedByNumber =
      payload.replacedByNumber ?? payload.newCertificateId ?? null;
  }

  const issuedAtRaw = payload.issuedAt ?? event.occurredAt;
  const issuedAt = new Date(issuedAtRaw);

  return {
    certificateNumber,
    candidateName: payload.candidateName ?? payload.holderId ?? "Unknown",
    courseName: payload.courseName ?? "Unknown",
    status,
    replacedByNumber,
    aggregateVersion: event.aggregateVersion,
    issuedAt: Number.isNaN(issuedAt.getTime()) ? new Date() : issuedAt,
    eventId: event.eventId,
    correlationId: event.correlationId,
    eventType: event.eventType,
  };
}

/** Loose event shape used by rebuild when mocking issuance /internal/events. */
export type ReplayableEvent = {
  eventId: string;
  eventType: string;
  schemaVersion: number;
  occurredAt: string;
  correlationId: string;
  causationId: string | null;
  aggregateId: string;
  aggregateVersion: number;
  payload: Record<string, unknown>;
};
