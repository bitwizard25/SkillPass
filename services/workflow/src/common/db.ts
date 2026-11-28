import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { WORKFLOW_DATABASE_URL } from "./config.js";
import { workflowSchema } from "./schema.js";

const globalForDb = globalThis as typeof globalThis & {
  __workflowSql?: ReturnType<typeof postgres>;
  __workflowDb?: ReturnType<typeof createDb>;
};

function createDb(client: ReturnType<typeof postgres>) {
  return drizzle(client, { schema: workflowSchema });
}

export function getSql(): ReturnType<typeof postgres> {
  if (!globalForDb.__workflowSql) {
    globalForDb.__workflowSql = postgres(WORKFLOW_DATABASE_URL, { max: 10 });
  }
  return globalForDb.__workflowSql;
}

export function getDb() {
  if (!globalForDb.__workflowDb) {
    globalForDb.__workflowDb = createDb(getSql());
  }
  return globalForDb.__workflowDb;
}

export type WorkflowDb = ReturnType<typeof getDb>;

export async function closeDb(): Promise<void> {
  if (globalForDb.__workflowSql) {
    await globalForDb.__workflowSql.end({ timeout: 5 });
    delete globalForDb.__workflowSql;
    delete globalForDb.__workflowDb;
  }
}
