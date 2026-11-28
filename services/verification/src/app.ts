import express from "express";
import {
  correlationMiddleware,
  createLogger,
  errorMiddleware,
} from "@skillpass/contracts";
import { getDb } from "./common/db.js";
import { ensureRedisConnected } from "./common/redis.js";
import { CertificatesRepository } from "./modules/certificates/repository.js";
import { createVerifyRouter } from "./modules/certificates/route.js";
import { CertificatesService } from "./modules/certificates/service.js";
import { PartnersRepository } from "./modules/partners/repository.js";
import { createPartnerVerifyRouter } from "./modules/partners/route.js";
import { PartnersService } from "./modules/partners/service.js";
import {
  createIssuanceEventsClient,
  type IssuanceEventsClient,
} from "./modules/rebuild/issuance-client.js";
import { createRebuildRouter } from "./modules/rebuild/route.js";
import { RebuildService } from "./modules/rebuild/service.js";

export type VerificationApp = {
  app: express.Express;
  services: {
    certificates: CertificatesService;
    partners: PartnersService;
    rebuild: RebuildService;
  };
  repos: {
    certificates: CertificatesRepository;
    partners: PartnersRepository;
  };
};

export type CreateVerificationAppOptions = {
  issuanceClient?: IssuanceEventsClient;
};

export async function createVerificationApp(
  options: CreateVerificationAppOptions = {},
): Promise<VerificationApp> {
  const logger = createLogger({ name: "verification" });
  const db = getDb();
  const redis = await ensureRedisConnected();

  const certificatesRepo = new CertificatesRepository(db);
  const partnersRepo = new PartnersRepository(db);
  const certificatesService = new CertificatesService(
    db,
    certificatesRepo,
    partnersRepo,
    redis,
  );
  const partnersService = new PartnersService(
    partnersRepo,
    certificatesRepo,
    redis,
  );

  const issuanceClient =
    options.issuanceClient ?? createIssuanceEventsClient();
  const rebuildService = new RebuildService(
    certificatesRepo,
    certificatesService,
    issuanceClient,
  );

  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use(correlationMiddleware(logger));

  app.get("/health", (_req, res) => {
    res.status(200).json({ ok: true, service: "verification" });
  });

  // Public verify — no auth, no HTTP to workflow/issuance
  app.use("/api/v1/verify", createVerifyRouter(certificatesService));

  // Partner bulk verify — API key auth only
  app.use(
    "/api/v1/partner/verify",
    createPartnerVerifyRouter(partnersService),
  );

  // Rebuild — issuance HTTP client isolated to rebuild module
  app.use("/internal/rebuild", createRebuildRouter(rebuildService));

  app.use(errorMiddleware);

  return {
    app,
    services: {
      certificates: certificatesService,
      partners: partnersService,
      rebuild: rebuildService,
    },
    repos: {
      certificates: certificatesRepo,
      partners: partnersRepo,
    },
  };
}
