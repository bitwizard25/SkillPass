import { createVerificationApp } from "./app.js";
import { closeDb } from "./common/db.js";
import { closeRedis } from "./common/redis.js";
import { createIssuanceEventsClient } from "./modules/rebuild/issuance-client.js";

async function main(): Promise<void> {
  const { services } = await createVerificationApp({
    issuanceClient: createIssuanceEventsClient(),
  });
  const result = await services.rebuild.rebuildFromIssuance();
  console.log(`Rebuild complete: replayed ${result.replayed} events`);
  await closeRedis();
  await closeDb();
}

main().catch(async (err: unknown) => {
  console.error(err);
  await closeRedis();
  await closeDb();
  process.exit(1);
});
