import { Router } from "express";
import type { RealtimeService } from "./service.js";

export function createRealtimeRouter(realtimeService: RealtimeService): Router {
  const router = Router();

  router.get("/stream", async (req, res, next) => {
    try {
      await realtimeService.openEventStream(res);
      req.socket.setTimeout(0);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
