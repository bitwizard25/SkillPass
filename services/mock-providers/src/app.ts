import express from "express";
import {
  correlationMiddleware,
  createLogger,
  errorMiddleware,
} from "@skillpass/contracts";
import type { RequestWithRawBody } from "./common/types.js";
import { createChannelsRouter } from "./modules/channels/route.js";
import { createChaosRouter } from "./modules/chaos/route.js";
import { createPartnerRouter } from "./modules/partner/route.js";

export function createMockProvidersApp(): express.Express {
  const logger = createLogger({ name: "mock-providers" });
  const app = express();
  app.use(
    express.json({
      limit: "1mb",
      verify: (req, _res, buf) => {
        (req as RequestWithRawBody).rawBody = buf.toString("utf8");
      },
    }),
  );
  app.use(correlationMiddleware(logger));

  app.get("/health", (_req, res) => {
    res.status(200).json({ ok: true, service: "mock-providers" });
  });

  app.use(createChannelsRouter());
  app.use(createPartnerRouter());
  app.use(createChaosRouter());
  app.use(errorMiddleware);

  return app;
}
