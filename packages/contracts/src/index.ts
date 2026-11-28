export {
  BatchApprovedPayloadSchema,
  BatchDecisionRecordedPayloadSchema,
  BatchEscalatedPayloadSchema,
  BatchSubmittedPayloadSchema,
  CertificateCancelRequestedPayloadSchema,
  CertificateCancelledPayloadSchema,
  CertificateCorrectionApprovedPayloadSchema,
  CertificateIssuedPayloadSchema,
  CertificateReplacedPayloadSchema,
  DeliveryStatusUpdatedPayloadSchema,
  EVENT_TYPES,
  EventEnvelopeSchema,
  PartnerWebhookRequiredPayloadSchema,
  parseEventEnvelope,
  type EventEnvelope,
  type EventType,
} from "./events.js";

export {
  ConflictError,
  DomainError,
  errorMiddleware,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type ErrorCode,
} from "./errors.js";

export {
  correlationMiddleware,
  createLogger,
  type Logger,
  type RequestWithContext,
} from "./logger.js";

export {
  createOutboxEventsTable,
  createProcessedEventsTable,
  OutboxPoller,
  SKILLPASS_EVENTS_EXCHANGE,
  type OutboxEventInsert,
  type OutboxEventRow,
  type OutboxEventsTable,
  type OutboxPollerDb,
  type OutboxPollerOptions,
  type ProcessedEventRow,
  type ProcessedEventsTable,
} from "./outbox.js";

export {
  assertSkillPassTopology,
  bindDurableQueue,
  createIdempotentConsumer,
  publishWithTtlRetry,
  SKILLPASS_DLX,
  type AmqpChannel,
  type BindDurableQueueOptions,
  type IdempotentConsumerOptions,
  type IdempotentHandlerTx,
  type RetryDelayOptions,
} from "./rabbitmq.js";
