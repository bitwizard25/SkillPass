CREATE TABLE IF NOT EXISTS "certificate_deliveries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "certificate_number" text NOT NULL,
  "candidate_id" text NOT NULL,
  "phone" text NOT NULL,
  "channel" text,
  "status" text NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "last_error" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "certificate_deliveries_cert_candidate_uidx"
  ON "certificate_deliveries" ("certificate_number", "candidate_id");

CREATE TABLE IF NOT EXISTS "webhook_deliveries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "partner_id" text NOT NULL,
  "certificate_number" text NOT NULL,
  "webhook_url" text NOT NULL,
  "payload_jsonb" jsonb NOT NULL,
  "status" text NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "next_retry_at" timestamp with time zone,
  "last_error" text
);

CREATE TABLE IF NOT EXISTS "outbox_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "event_id" text NOT NULL,
  "event_type" text NOT NULL,
  "aggregate_id" text NOT NULL,
  "correlation_id" text NOT NULL,
  "envelope" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "published_at" timestamp with time zone,
  CONSTRAINT "outbox_events_event_id_unique" UNIQUE("event_id")
);

CREATE TABLE IF NOT EXISTS "processed_events" (
  "event_id" text PRIMARY KEY NOT NULL,
  "processed_at" timestamp with time zone DEFAULT now() NOT NULL
);
