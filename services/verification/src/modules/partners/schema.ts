import {
  boolean,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const partnerApiKeys = pgTable("partner_api_keys", {
  id: uuid("id").defaultRandom().primaryKey(),
  partnerName: text("partner_name").notNull(),
  keyHash: text("key_hash").notNull().unique(),
  webhookUrl: text("webhook_url").notNull(),
  webhookSecret: text("webhook_secret").notNull(),
  rateLimitPerMin: integer("rate_limit_per_min").notNull(),
  active: boolean("active").notNull().default(true),
});

export const partnerCertLookups = pgTable(
  "partner_cert_lookups",
  {
    partnerId: uuid("partner_id").notNull(),
    certificateNumber: text("certificate_number").notNull(),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.partnerId, table.certificateNumber] }),
  ],
);

export type PartnerApiKey = typeof partnerApiKeys.$inferSelect;
export type PartnerCertLookup = typeof partnerCertLookups.$inferSelect;
