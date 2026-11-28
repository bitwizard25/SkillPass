import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { NOTIFICATION_DATABASE_URL } from "./config.js";
import { notificationSchema } from "./schema.js";

const globalForDb = globalThis as typeof globalThis & {
  __notificationSql?: ReturnType<typeof postgres>;
  __notificationDb?: ReturnType<typeof createDb>;
};

function createDb(client: ReturnType<typeof postgres>) {
  return drizzle(client, { schema: notificationSchema });
}

export function getSql(): ReturnType<typeof postgres> {
  if (!globalForDb.__notificationSql) {
    globalForDb.__notificationSql = postgres(NOTIFICATION_DATABASE_URL, {
      max: 10,
    });
  }
  return globalForDb.__notificationSql;
}

export function getDb() {
  if (!globalForDb.__notificationDb) {
    globalForDb.__notificationDb = createDb(getSql());
  }
  return globalForDb.__notificationDb;
}

export type NotificationDb = ReturnType<typeof getDb>;

export async function closeDb(): Promise<void> {
  if (globalForDb.__notificationSql) {
    await globalForDb.__notificationSql.end({ timeout: 5 });
    delete globalForDb.__notificationSql;
    delete globalForDb.__notificationDb;
  }
}
