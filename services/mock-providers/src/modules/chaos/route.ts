import { Router } from "express";
import { z } from "zod";
import { ValidationError } from "@skillpass/contracts";
import { getChaos, getLogs, resetChaos, setChaos } from "../../common/chaos.js";

const chaosConfigSchema = z.object({
  whatsappFailRate: z.number().min(0).max(1).optional(),
  whatsappOffline: z.boolean().optional(),
  smsFailRate: z.number().min(0).max(1).optional(),
  smsOffline: z.boolean().optional(),
  partnerOffline: z.record(z.boolean()).optional(),
  delayMs: z.number().int().nonnegative().optional(),
});

export function createChaosRouter(): Router {
  const router = Router();

  router.post("/chaos/config", (req, res, next) => {
    try {
      const parsed = chaosConfigSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError("Invalid chaos config", parsed.error.flatten());
      }
      const data = parsed.data;
      const nextConfig = setChaos({
        ...(data.whatsappFailRate !== undefined
          ? { whatsappFailRate: data.whatsappFailRate }
          : {}),
        ...(data.whatsappOffline !== undefined
          ? { whatsappOffline: data.whatsappOffline }
          : {}),
        ...(data.smsFailRate !== undefined
          ? { smsFailRate: data.smsFailRate }
          : {}),
        ...(data.smsOffline !== undefined
          ? { smsOffline: data.smsOffline }
          : {}),
        ...(data.partnerOffline !== undefined
          ? { partnerOffline: data.partnerOffline }
          : {}),
        ...(data.delayMs !== undefined ? { delayMs: data.delayMs } : {}),
      });
      res.status(200).json({ ok: true, config: nextConfig });
    } catch (err) {
      next(err);
    }
  });

  router.get("/chaos/logs", (_req, res) => {
    res.status(200).json({ logs: getLogs() });
  });

  router.post("/chaos/reset", (_req, res) => {
    resetChaos();
    res.status(200).json({ ok: true, config: getChaos() });
  });

  return router;
}
