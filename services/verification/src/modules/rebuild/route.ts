import { Router } from "express";
import type { RebuildService } from "./service.js";

export function createRebuildRouter(rebuildService: RebuildService): Router {
  const router = Router();

  router.post("/", async (_req, res, next) => {
    try {
      const result = await rebuildService.rebuildFromIssuance();
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
