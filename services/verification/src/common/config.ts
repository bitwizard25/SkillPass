export const VERIFICATION_PORT = Number(process.env.VERIFICATION_PORT ?? 4003);

export const VERIFICATION_DATABASE_URL =
  process.env.VERIFICATION_DATABASE_URL ??
  "postgresql://skillpass:skillpass@localhost:5432/verification_db";

export const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";

export const RABBITMQ_URL =
  process.env.RABBITMQ_URL ?? "amqp://skillpass:skillpass@localhost:5672";

export const ISSUANCE_INTERNAL_URL =
  process.env.ISSUANCE_INTERNAL_URL ?? "http://localhost:4002";

export const CERT_CACHE_TTL_SECONDS = 300;
export const CERT_CACHE_KEY_PREFIX = "cert:";
export const RATE_LIMIT_WINDOW_MS = 60_000;
export const BULK_VERIFY_MAX_CERTS = 1_000;
export const VERIFICATION_QUEUE = "verification.certificates";

export const PARTNER_ALPHA_KEY = "partner-alpha-key";
export const PARTNER_BETA_KEY = "partner-beta-key";
export const PARTNER_ALPHA_WEBHOOK =
  process.env.PARTNER_ALPHA_WEBHOOK ??
  "http://localhost:4010/partner/partner-alpha/webhook";
export const PARTNER_BETA_WEBHOOK =
  process.env.PARTNER_BETA_WEBHOOK ??
  "http://localhost:4010/partner/partner-beta/webhook";
export const DEFAULT_PARTNER_RATE_LIMIT_PER_MIN = 60;
