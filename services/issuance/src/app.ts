import express from "express";
import {
  correlationMiddleware,
  createLogger,
  errorMiddleware,
} from "@skillpass/contracts";
import { getDb } from "./common/db.js";
import { CertificatesRepository } from "./modules/certificates/repository.js";
import { CertificatesService } from "./modules/certificates/service.js";
import {
  createCertificatesRouter,
  createInternalEventsRouter,
} from "./modules/certificates/route.js";
import { JobsRepository } from "./modules/jobs/repository.js";
import { createInternalJobsRouter } from "./modules/jobs/route.js";
import { IssuanceService } from "./modules/jobs/service.js";

export type IssuanceApp = {
  app: express.Express;
  services: {
    issuance: IssuanceService;
    certificates: CertificatesService;
  };
  repos: {
    jobs: JobsRepository;
    certificates: CertificatesRepository;
  };
};

export function createIssuanceApp(): IssuanceApp {
  const logger = createLogger({ name: "issuance" });
  const db = getDb();

  const jobsRepo = new JobsRepository(db);
  const certsRepo = new CertificatesRepository(db);
  const issuanceService = new IssuanceService(db, jobsRepo, certsRepo);
  const certificatesService = new CertificatesService(db, certsRepo);

  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use(correlationMiddleware(logger));

  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok", service: "issuance" });
  });

  app.use(
    "/api/v1/certificates",
    createCertificatesRouter(certificatesService),
  );
  app.use("/internal", createInternalEventsRouter(certificatesService));
  app.use("/internal", createInternalJobsRouter(issuanceService));

  app.use(errorMiddleware);

  return {
    app,
    services: {
      issuance: issuanceService,
      certificates: certificatesService,
    },
    repos: {
      jobs: jobsRepo,
      certificates: certsRepo,
    },
  };
}
