import { join } from "node:path";

export const ISSUANCE_PORT = Number(process.env.ISSUANCE_PORT ?? 4002);

export const ISSUANCE_DATABASE_URL =
  process.env.ISSUANCE_DATABASE_URL ??
  "postgresql://skillpass:skillpass@localhost:5432/issuance_db";

export const CERT_STORAGE_DIR =
  process.env.CERT_STORAGE_DIR ?? join(process.cwd(), "storage", "certs");

export const VERIFY_BASE_URL =
  process.env.VERIFY_BASE_URL ?? "http://localhost:4003";

export const RABBITMQ_URL =
  process.env.RABBITMQ_URL ?? "amqp://skillpass:skillpass@localhost:5672";

export const DOWNLOAD_HMAC_SECRET =
  process.env.DOWNLOAD_HMAC_SECRET ?? "skillpass-dev-download-hmac";

export const JWT_SECRET = process.env.JWT_SECRET ?? "skillpass-dev-jwt-secret";

export const DOWNLOAD_TOKEN_TTL_SECONDS = Number(
  process.env.DOWNLOAD_TOKEN_TTL_SECONDS ?? 300,
);

export const CERT_YEAR = 2026;
export const ISSUANCE_QUEUE = "issuance.batch-approved";
export const CANCEL_QUEUE = "issuance.certificate-cancel";
export const CORRECTION_QUEUE = "issuance.certificate-correction";
