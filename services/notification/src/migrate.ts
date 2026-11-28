import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { NOTIFICATION_DATABASE_URL } from "./common/config.js";

async function main(): Promise<void> {
  const migrationsFolder = join(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "drizzle",
  );
  const sql = postgres(NOTIFICATION_DATABASE_URL, { max: 1 });
  const db = drizzle(sql);
  await migrate(db, { migrationsFolder });
  await sql.end({ timeout: 5 });
  console.log("notification_db migrations applied");
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
