import {
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const webhookDeliveries = pgTable("webhook_deliveries", {
  id: uuid("id").defaultRandom().primaryKey(),
  partnerId: text("partner_id").notNull(),
  certificateNumber: text("certificate_number").notNull(),
  webhookUrl: text("webhook_url").notNull(),
  payloadJsonb: jsonb("payload_jsonb").$type<Record<string, unknown>>().notNull(),
  status: text("status").notNull(),
  attempts: integer("attempts").notNull().default(0),
  nextRetryAt: timestamp("next_retry_at", { withTimezone: true }),
  lastError: text("last_error"),
});

export type WebhookDelivery = typeof webhookDeliveries.$inferSelect;
export type WebhookDeliveryInsert = typeof webhookDeliveries.$inferInsert;
