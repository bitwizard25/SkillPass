export const NOTIFICATION_PORT = Number(process.env.NOTIFICATION_PORT ?? 4004);

export const NOTIFICATION_DATABASE_URL =
  process.env.NOTIFICATION_DATABASE_URL ??
  "postgresql://skillpass:skillpass@localhost:5432/notification_db";

export const RABBITMQ_URL =
  process.env.RABBITMQ_URL ?? "amqp://skillpass:skillpass@localhost:5672";

export const NOTIFICATION_ISSUED_QUEUE = "notification.certificate-issued";
export const NOTIFICATION_WEBHOOK_QUEUE = "notification.partner-webhooks";

export function getMockProvidersUrl(): string {
  return process.env.MOCK_PROVIDERS_URL ?? "http://localhost:4010";
}

export function getWhatsappUrl(): string {
  return (
    process.env.WHATSAPP_URL ?? `${getMockProvidersUrl()}/whatsapp/send`
  );
}

export function getSmsUrl(): string {
  return process.env.SMS_URL ?? `${getMockProvidersUrl()}/sms/send`;
}

export function getWebhookHmacSecret(): string {
  return process.env.WEBHOOK_HMAC_SECRET ?? "skillpass-webhook-dev-secret";
}

export function getWebhookRetryBaseMs(): number {
  return Number(process.env.WEBHOOK_RETRY_BASE_MS ?? 500);
}

export function getDeliveryRetryBaseMs(): number {
  return Number(process.env.DELIVERY_RETRY_BASE_MS ?? 50);
}

export function getWebhookRetryPollMs(): number {
  return Number(process.env.WEBHOOK_RETRY_POLL_MS ?? 200);
}

export function getHmacMaxSkewSeconds(): number {
  return Number(process.env.HMAC_MAX_SKEW_SECONDS ?? 300);
}

/** @deprecated prefer getters for testability */
export const MOCK_PROVIDERS_URL = getMockProvidersUrl();
export const WHATSAPP_URL = getWhatsappUrl();
export const SMS_URL = getSmsUrl();
export const WEBHOOK_HMAC_SECRET = getWebhookHmacSecret();
export const WEBHOOK_RETRY_BASE_MS = getWebhookRetryBaseMs();
export const DELIVERY_RETRY_BASE_MS = getDeliveryRetryBaseMs();
export const WEBHOOK_RETRY_POLL_MS = getWebhookRetryPollMs();
export const HMAC_MAX_SKEW_SECONDS = getHmacMaxSkewSeconds();

export const WHATSAPP_MAX_ATTEMPTS = 3;
export const SMS_MAX_ATTEMPTS = 3;
