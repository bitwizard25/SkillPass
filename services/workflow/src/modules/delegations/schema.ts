import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "../auth/schema.js";

export const officerDelegations = pgTable("officer_delegations", {
  id: uuid("id").defaultRandom().primaryKey(),
  delegatorId: uuid("delegator_id")
    .notNull()
    .references(() => users.id),
  delegateId: uuid("delegate_id")
    .notNull()
    .references(() => users.id),
  districtId: text("district_id").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type OfficerDelegationRow = typeof officerDelegations.$inferSelect;
