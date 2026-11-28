import {
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const certificateDeliveries = pgTable(
  "certificate_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    certificateNumber: text("certificate_number").notNull(),
    candidateId: text("candidate_id").notNull(),
    phone: text("phone").notNull(),
    channel: text("channel"),
    status: text("status").notNull(),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("certificate_deliveries_cert_candidate_uidx").on(
      table.certificateNumber,
      table.candidateId,
    ),
  ],
);

export type CertificateDelivery = typeof certificateDeliveries.$inferSelect;
export type CertificateDeliveryInsert =
  typeof certificateDeliveries.$inferInsert;
