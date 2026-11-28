export const WORKFLOW_PORT = Number(process.env.WORKFLOW_PORT ?? 4001);
export const WORKFLOW_DATABASE_URL =
  process.env.WORKFLOW_DATABASE_URL ??
  "postgresql://skillpass:skillpass@localhost:5432/workflow_db";
export const JWT_SECRET = process.env.JWT_SECRET ?? "skillpass-dev-jwt-secret";
export const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN ?? "8h";
export const RABBITMQ_URL =
  process.env.RABBITMQ_URL ?? "amqp://skillpass:skillpass@localhost:5672";
export const LARGE_BATCH_THRESHOLD = 50;
export const DISTRICT_QUORUM = 2;
export const SLA_CHECK_INTERVAL_MS = Number(
  process.env.SLA_CHECK_INTERVAL_MS ?? 5_000,
);
export const STAGE_SLA_SECONDS = Number(process.env.STAGE_SLA_SECONDS ?? 30);
export const SEED_PASSWORD = "password123";
export const DISTRICT_1 = "district-1";
export const CENTRE_1 = "centre-1";
export const CENTRE_2 = "centre-2";
