import type postgres from "postgres";

/** Idempotent DDL for corrections-owned tables (safe alongside workstream A migrations). */
export async function ensureCorrectionsTables(
  sql: ReturnType<typeof postgres>,
): Promise<void> {
  await sql`CREATE EXTENSION IF NOT EXISTS pgcrypto`;

  await sql`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      actor_id uuid NOT NULL,
      action text NOT NULL,
      entity_id text NOT NULL,
      rule_version_id uuid,
      metadata_jsonb jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS corrections (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      candidate_user_id uuid NOT NULL,
      cert_no text NOT NULL,
      certificate_id uuid NOT NULL,
      corrected_name text NOT NULL,
      reason text NOT NULL,
      status text NOT NULL DEFAULT 'PENDING',
      decided_by uuid,
      decision_reason text,
      created_at timestamptz NOT NULL DEFAULT now(),
      decided_at timestamptz
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS certificate_cancellations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      cert_no text NOT NULL,
      certificate_id uuid NOT NULL,
      reason text NOT NULL,
      requested_by uuid NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS outbox_events (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      event_id text NOT NULL UNIQUE,
      event_type text NOT NULL,
      aggregate_id text NOT NULL,
      correlation_id text NOT NULL,
      envelope jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      published_at timestamptz
    )
  `;
}
