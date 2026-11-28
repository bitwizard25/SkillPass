CREATE EXTENSION IF NOT EXISTS "pgcrypto";
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "verified_certificates" (
  "certificate_number" text PRIMARY KEY NOT NULL,
  "candidate_name" text NOT NULL,
  "course_name" text NOT NULL,
  "status" text NOT NULL,
  "replaced_by_number" text,
  "aggregate_version" integer NOT NULL,
  "issued_at" timestamptz NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "partner_api_keys" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "partner_name" text NOT NULL,
  "key_hash" text NOT NULL,
  "webhook_url" text NOT NULL,
  "webhook_secret" text NOT NULL,
  "rate_limit_per_min" integer NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  CONSTRAINT "partner_api_keys_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "partner_cert_lookups" (
  "partner_id" uuid NOT NULL,
  "certificate_number" text NOT NULL,
  "last_checked_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "partner_cert_lookups_partner_id_certificate_number_pk" PRIMARY KEY("partner_id","certificate_number")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "outbox_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "event_id" text NOT NULL,
  "event_type" text NOT NULL,
  "aggregate_id" text NOT NULL,
  "correlation_id" text NOT NULL,
  "envelope" jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "published_at" timestamptz,
  CONSTRAINT "outbox_events_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "processed_events" (
  "event_id" text PRIMARY KEY NOT NULL,
  "processed_at" timestamptz DEFAULT now() NOT NULL
);
