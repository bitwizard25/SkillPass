import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { VERIFICATION_DATABASE_URL } from "./config.js";
import { verificationSchema } from "./schema.js";

const globalForDb = globalThis as typeof globalThis & {
  __verificationSql?: ReturnType<typeof postgres>;
  __verificationDb?: ReturnType<typeof createDb>;
};

function createDb(client: ReturnType<typeof postgres>) {
  return drizzle(client, { schema: verificationSchema });
}

export function getSql(): ReturnType<typeof postgres> {
  if (!globalForDb.__verificationSql) {
    globalForDb.__verificationSql = postgres(VERIFICATION_DATABASE_URL, {
      max: 10,
    });
  }
  return globalForDb.__verificationSql;
}

export function getDb() {
  if (!globalForDb.__verificationDb) {
    globalForDb.__verificationDb = createDb(getSql());
  }
  return globalForDb.__verificationDb;
}

export type VerificationDb = ReturnType<typeof getDb>;

export async function closeDb(): Promise<void> {
  if (globalForDb.__verificationSql) {
    await globalForDb.__verificationSql.end({ timeout: 5 });
    delete globalForDb.__verificationSql;
    delete globalForDb.__verificationDb;
  }
}
