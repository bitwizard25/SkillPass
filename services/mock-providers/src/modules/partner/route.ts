import { Router, type Request, type Response, type NextFunction } from "express";
import {
  appendLog,
  applyDelay,
  getChaos,
} from "../../common/chaos.js";
import type { RequestWithRawBody } from "../../common/types.js";

function pickHeaders(req: Request): Record<string, string | string[] | undefined> {
  return {
    "content-type": req.headers["content-type"],
    "x-correlation-id": req.headers["x-correlation-id"],
    "x-skillpass-timestamp": req.headers["x-skillpass-timestamp"],
    "x-skillpass-signature": req.headers["x-skillpass-signature"],
  };
}

export function createPartnerRouter(): Router {
  const router = Router();

  router.post(
    "/partner/:partnerId/webhook",
    (req: Request, res: Response, next: NextFunction) => {
      void (async () => {
        try {
          await applyDelay();
          const partnerId = String(req.params.partnerId ?? "");
          const chaos = getChaos();
          const offline = chaos.partnerOffline[partnerId] === true;
          const path = `/partner/${partnerId}/webhook`;
          const rawBody = (req as RequestWithRawBody).rawBody;

          if (offline) {
            appendLog({
              at: new Date().toISOString(),
              method: "POST",
              path,
              headers: pickHeaders(req),
              body: req.body,
              ...(rawBody !== undefined ? { rawBody } : {}),
              outcome: "offline",
              statusCode: 503,
            });
            res.status(503).json({ ok: false, error: "partner_offline", partnerId });
            return;
          }

          appendLog({
            at: new Date().toISOString(),
            method: "POST",
            path,
            headers: pickHeaders(req),
            body: req.body,
            ...(rawBody !== undefined ? { rawBody } : {}),
            outcome: "ok",
            statusCode: 200,
          });
          res.status(200).json({ ok: true, partnerId });
        } catch (err) {
          next(err);
        }
      })();
    },
  );

  return router;
}
