import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { ISSUANCE_DATABASE_URL } from "./config.js";
import { issuanceSchema } from "./schema.js";

const globalForDb = globalThis as typeof globalThis & {
  __issuanceSql?: ReturnType<typeof postgres> | undefined;
  __issuanceDb?: ReturnType<typeof createDb> | undefined;
};

function createDb(client: ReturnType<typeof postgres>) {
  return drizzle(client, { schema: issuanceSchema });
}

export function getSql(): ReturnType<typeof postgres> {
  if (!globalForDb.__issuanceSql) {
    globalForDb.__issuanceSql = postgres(ISSUANCE_DATABASE_URL, { max: 10 });
  }
  return globalForDb.__issuanceSql;
}

export function getDb() {
  if (!globalForDb.__issuanceDb) {
    globalForDb.__issuanceDb = createDb(getSql());
  }
  return globalForDb.__issuanceDb;
}

export type IssuanceDb = ReturnType<typeof getDb>;
export type IssuanceTx = Parameters<
  Parameters<IssuanceDb["transaction"]>[0]
>[0];

export async function closeDb(): Promise<void> {
  if (globalForDb.__issuanceSql) {
    await globalForDb.__issuanceSql.end({ timeout: 5 });
    delete globalForDb.__issuanceSql;
    delete globalForDb.__issuanceDb;
  }
}
