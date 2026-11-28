import express from "express";
import {
  correlationMiddleware,
  createLogger,
  errorMiddleware,
  parseEventEnvelope,
} from "@skillpass/contracts";
import { getDb } from "./common/db.js";
import { DeliveriesRepository } from "./modules/deliveries/repository.js";
import { DeliveriesService } from "./modules/deliveries/service.js";
import { WebhooksRepository } from "./modules/webhooks/repository.js";
import { startWebhookRetryWorker } from "./modules/webhooks/retry-worker.js";
import { WebhooksService } from "./modules/webhooks/service.js";

export type NotificationApp = {
  app: express.Express;
  services: {
    deliveries: DeliveriesService;
    webhooks: WebhooksService;
  };
  startRetryWorker: () => () => void;
};

export function createNotificationApp(): NotificationApp {
  const logger = createLogger({ name: "notification" });
  const db = getDb();

  const deliveriesRepo = new DeliveriesRepository(db);
  const deliveriesService = new DeliveriesService(db, deliveriesRepo);
  const webhooksRepo = new WebhooksRepository(db);
  const webhooksService = new WebhooksService(db, webhooksRepo);

  const app = express();
  app.use(express.json());
  app.use(correlationMiddleware(logger));

  app.get("/health", (_req, res) => {
    res.status(200).json({ ok: true, service: "notification" });
  });

  app.post("/internal/deliveries/certificate-issued", async (req, res, next) => {
    try {
      const event = parseEventEnvelope(req.body);
      await deliveriesService.handleCertificateIssued(event);
      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.post("/internal/webhooks/partner-required", async (req, res, next) => {
    try {
      const event = parseEventEnvelope(req.body);
      const deliveryId =
        await webhooksService.handlePartnerWebhookRequired(event);
      res.status(200).json({ ok: true, deliveryId });
    } catch (err) {
      next(err);
    }
  });

  app.post("/internal/webhooks/retry-once", async (_req, res, next) => {
    try {
      const processed = await webhooksService.processDueRetries();
      res.status(200).json({ ok: true, processed });
    } catch (err) {
      next(err);
    }
  });

  app.use(errorMiddleware);

  return {
    app,
    services: {
      deliveries: deliveriesService,
      webhooks: webhooksService,
    },
    startRetryWorker: () => startWebhookRetryWorker(webhooksService),
  };
}
