import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { DomainError, ValidationError } from "@skillpass/contracts";
import type { AuthedRequest } from "../auth/rbac.js";
import { requireRoles } from "../auth/rbac.js";
import type { BatchesService } from "./service.js";

const upload = multer({ storage: multer.memoryStorage() });

const createBodySchema = z.object({
  courseId: z.string().uuid(),
});

export function createBatchesRouter(batchesService: BatchesService): Router {
  const router = Router();

  router.get(
    "/",
    requireRoles(
      "TRAINING_CENTRE",
      "DISTRICT_OFFICER",
      "QUALITY_REVIEWER",
      "STATE_OFFICER",
    ),
    async (req, res, next) => {
      try {
        const user = (req as AuthedRequest).user!;
        const batches = await batchesService.listVisibleBatches(user);
        res.status(200).json({ batches });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/",
    requireRoles("TRAINING_CENTRE"),
    async (req, res, next) => {
      try {
        const parsed = createBodySchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError("Invalid batch payload", parsed.error.flatten());
        }
        const user = (req as AuthedRequest).user!;
        const batch = await batchesService.createDraftBatch(user, parsed.data);
        res.status(201).json(batch);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/:batchId/candidates/upload",
    requireRoles("TRAINING_CENTRE"),
    upload.single("file"),
    async (req, res, next) => {
      try {
        const user = (req as AuthedRequest).user!;
        const file = req.file;
        if (!file) throw new ValidationError("file is required");
        const result = await batchesService.uploadCandidates(
          user,
          req.params.batchId!,
          file,
        );
        res.status(200).json(result);
      } catch (err) {
        if (
          err instanceof DomainError &&
          err.statusCode === 422 &&
          err.details &&
          typeof err.details === "object" &&
          "errors" in err.details
        ) {
          res.status(422).json({ errors: (err.details as { errors: unknown }).errors });
          return;
        }
        next(err);
      }
    },
  );

  return router;
}
