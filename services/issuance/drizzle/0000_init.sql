CREATE TABLE IF NOT EXISTS "certificates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "certificate_number" text NOT NULL,
  "batch_id" uuid NOT NULL,
  "candidate_id" text NOT NULL,
  "course_id" text NOT NULL,
  "candidate_name" text NOT NULL,
  "candidate_phone" text NOT NULL,
  "course_name" text NOT NULL,
  "status" text NOT NULL,
  "replaced_by_number" text,
  "aggregate_version" integer DEFAULT 1 NOT NULL,
  "pdf_path" text NOT NULL,
  "issued_at" timestamp with time zone NOT NULL,
  CONSTRAINT "certificates_certificate_number_unique" UNIQUE("certificate_number")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "certificates_candidate_course_valid_uidx"
  ON "certificates" ("candidate_id", "course_id")
  WHERE status = 'VALID';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "certificate_events" (
  "seq" bigserial PRIMARY KEY,
  "event_id" text NOT NULL,
  "certificate_number" text NOT NULL,
  "event_type" text NOT NULL,
  "aggregate_version" integer NOT NULL,
  "payload_jsonb" jsonb NOT NULL,
  "occurred_at" timestamp with time zone NOT NULL,
  CONSTRAINT "certificate_events_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "correction_intents" (
  "correction_id" uuid PRIMARY KEY NOT NULL,
  "certificate_id" uuid NOT NULL,
  "new_candidate_name" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "issuance_jobs" (
  "batch_id" uuid NOT NULL,
  "candidate_id" text NOT NULL,
  "course_id" text NOT NULL,
  "candidate_name" text NOT NULL,
  "candidate_phone" text NOT NULL,
  "course_name" text NOT NULL,
  "status" text DEFAULT 'PENDING' NOT NULL,
  "error" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "issuance_jobs_batch_id_candidate_id_pk" PRIMARY KEY("batch_id","candidate_id")
);
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "processed_events" (
  "event_id" text PRIMARY KEY NOT NULL,
  "processed_at" timestamp with time zone DEFAULT now() NOT NULL
);
