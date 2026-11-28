import {
  DEFAULT_PARTNER_RATE_LIMIT_PER_MIN,
  PARTNER_ALPHA_KEY,
  PARTNER_ALPHA_WEBHOOK,
  PARTNER_BETA_KEY,
  PARTNER_BETA_WEBHOOK,
} from "./common/config.js";
import { closeDb, getDb } from "./common/db.js";
import { PartnersRepository } from "./modules/partners/repository.js";
import { hashApiKey } from "./modules/partners/service.js";

async function main(): Promise<void> {
  const db = getDb();
  const partnersRepo = new PartnersRepository(db);

  await partnersRepo.upsertPartner({
    partnerName: "partner-alpha",
    keyHash: hashApiKey(PARTNER_ALPHA_KEY),
    webhookUrl: PARTNER_ALPHA_WEBHOOK,
    webhookSecret: "alpha-webhook-secret",
    rateLimitPerMin: DEFAULT_PARTNER_RATE_LIMIT_PER_MIN,
    active: true,
  });

  await partnersRepo.upsertPartner({
    partnerName: "partner-beta",
    keyHash: hashApiKey(PARTNER_BETA_KEY),
    webhookUrl: PARTNER_BETA_WEBHOOK,
    webhookSecret: "beta-webhook-secret",
    rateLimitPerMin: DEFAULT_PARTNER_RATE_LIMIT_PER_MIN,
    active: true,
  });

  console.log("Seeded partner-alpha-key and partner-beta-key");
  await closeDb();
}

main().catch(async (err: unknown) => {
  console.error(err);
  await closeDb();
  process.exit(1);
});
