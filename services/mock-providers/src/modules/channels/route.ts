import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { ValidationError } from "@skillpass/contracts";
import {
  appendLog,
  applyDelay,
  getChaos,
  shouldFail,
} from "../../common/chaos.js";

const sendBodySchema = z.object({
  phone: z.string().min(1),
  message: z.string().min(1),
}).passthrough();

function pickHeaders(req: Request): Record<string, string | string[] | undefined> {
  return {
    "content-type": req.headers["content-type"],
    "x-correlation-id": req.headers["x-correlation-id"],
    "x-skillpass-timestamp": req.headers["x-skillpass-timestamp"],
    "x-skillpass-signature": req.headers["x-skillpass-signature"],
  };
}

async function handleChannelSend(
  channel: "whatsapp" | "sms",
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const parsed = sendBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError("Invalid send body", parsed.error.flatten());
    }

    await applyDelay();
    const chaos = getChaos();
    const offline = channel === "whatsapp" ? chaos.whatsappOffline : chaos.smsOffline;
    const failRate = channel === "whatsapp" ? chaos.whatsappFailRate : chaos.smsFailRate;
    const path = req.path;

    if (offline) {
      appendLog({
        at: new Date().toISOString(),
        method: "POST",
        path,
        headers: pickHeaders(req),
        body: parsed.data,
        outcome: "offline",
        statusCode: 503,
      });
      res.status(503).json({ ok: false, error: `${channel}_offline` });
      return;
    }

    if (shouldFail(failRate)) {
      appendLog({
        at: new Date().toISOString(),
        method: "POST",
        path,
        headers: pickHeaders(req),
        body: parsed.data,
        outcome: "fail",
        statusCode: 500,
      });
      res.status(500).json({ ok: false, error: `${channel}_fail` });
      return;
    }

    appendLog({
      at: new Date().toISOString(),
      method: "POST",
      path,
      headers: pickHeaders(req),
      body: parsed.data,
      outcome: "ok",
      statusCode: 200,
    });
    res.status(200).json({ ok: true, channel, phone: parsed.data.phone });
  } catch (err) {
    next(err);
  }
}

export function createChannelsRouter(): Router {
  const router = Router();

  router.post("/whatsapp/send", (req, res, next) => {
    void handleChannelSend("whatsapp", req, res, next);
  });

  router.post("/sms/send", (req, res, next) => {
    void handleChannelSend("sms", req, res, next);
  });

  return router;
}
