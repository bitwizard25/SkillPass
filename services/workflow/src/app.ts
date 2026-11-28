import express from "express";
import {
  correlationMiddleware,
  createLogger,
  errorMiddleware,
} from "@skillpass/contracts";
import { getDb } from "./common/db.js";
import { ApprovalsRepository } from "./modules/approvals/repository.js";
import { createApprovalsRouter } from "./modules/approvals/route.js";
import { ApprovalsService } from "./modules/approvals/service.js";
import { startSlaWatchdog } from "./modules/approvals/watchdog.js";
import { AuthRepository } from "./modules/auth/repository.js";
import { createAuthMiddleware } from "./modules/auth/rbac.js";
import { createAuthRouter } from "./modules/auth/route.js";
import { AuthService } from "./modules/auth/service.js";
import { BatchesRepository } from "./modules/batches/repository.js";
import { createBatchesRouter } from "./modules/batches/route.js";
import { BatchesService } from "./modules/batches/service.js";
import { CoursesRepository } from "./modules/courses/repository.js";
import { createCoursesRouter } from "./modules/courses/route.js";
import { CoursesService } from "./modules/courses/service.js";
import { DelegationsRepository } from "./modules/delegations/repository.js";
import { createDelegationsRouter } from "./modules/delegations/route.js";
import { DelegationsService } from "./modules/delegations/service.js";
import { CorrectionsRepository } from "./modules/corrections/repository.js";
import {
  createCertificateCancelRouter,
  createCorrectionsRouter,
} from "./modules/corrections/route.js";
import { CorrectionsService } from "./modules/corrections/service.js";
import { createRealtimeRouter } from "./modules/realtime/route.js";
import { RealtimeService } from "./modules/realtime/service.js";

export type WorkflowApp = {
  app: express.Express;
  startWatchdog: () => () => void;
  services: {
    auth: AuthService;
    courses: CoursesService;
    batches: BatchesService;
    approvals: ApprovalsService;
    delegations: DelegationsService;
    corrections: CorrectionsService;
    realtime: RealtimeService;
  };
  repos: {
    batches: BatchesRepository;
    approvals: ApprovalsRepository;
  };
};

export function createWorkflowApp(): WorkflowApp {
  const logger = createLogger({ name: "workflow" });
  const db = getDb();

  const authRepo = new AuthRepository(db);
  const authService = new AuthService(authRepo);
  const coursesRepo = new CoursesRepository(db);
  const coursesService = new CoursesService(coursesRepo);
  const batchesRepo = new BatchesRepository(db);
  const batchesService = new BatchesService(batchesRepo, coursesService);
  const delegationsRepo = new DelegationsRepository(db);
  const delegationsService = new DelegationsService(delegationsRepo);
  const approvalsRepo = new ApprovalsRepository(db);
  const approvalsService = new ApprovalsService(
    approvalsRepo,
    batchesRepo,
    delegationsService,
    coursesRepo,
  );
  const correctionsRepo = new CorrectionsRepository(db);
  const correctionsService = new CorrectionsService(correctionsRepo);
  const realtimeService = new RealtimeService();

  const app = express();
  app.use(express.json());
  app.use(correlationMiddleware(logger));

  app.get("/health", (_req, res) => {
    res.status(200).json({ ok: true, service: "workflow" });
  });

  app.use("/api/v1/auth", createAuthRouter(authService));

  const authenticate = createAuthMiddleware(authService);
  app.use("/api/v1", authenticate);
  app.use("/api/v1/courses", createCoursesRouter(coursesService));
  app.use("/api/v1/batches", createBatchesRouter(batchesService));
  app.use("/api/v1/batches", createApprovalsRouter(approvalsService));
  app.use("/api/v1/delegations", createDelegationsRouter(delegationsService));
  app.use(
    "/api/v1/certificates",
    createCertificateCancelRouter(correctionsService),
  );
  app.use("/api/v1/corrections", createCorrectionsRouter(correctionsService));
  app.use("/api/v1/events", createRealtimeRouter(realtimeService));

  app.use(errorMiddleware);

  return {
    app,
    startWatchdog: () => startSlaWatchdog(approvalsService),
    services: {
      auth: authService,
      courses: coursesService,
      batches: batchesService,
      approvals: approvalsService,
      delegations: delegationsService,
      corrections: correctionsService,
      realtime: realtimeService,
    },
    repos: {
      batches: batchesRepo,
      approvals: approvalsRepo,
    },
  };
}
