import { Router } from "express";
import { z } from "zod";
import { ValidationError } from "@skillpass/contracts";
import type { IssuanceService } from "./service.js";

const enqueueBodySchema = z.object({
  batchId: z.string().uuid(),
  candidates: z
    .array(
      z.object({
        candidateId: z.string().min(1),
        courseId: z.string().min(1),
        candidateName: z.string().min(1),
        candidatePhone: z.string().min(1),
        courseName: z.string().min(1),
        qualifies: z.boolean().optional(),
        overrideReason: z.string().min(1).optional(),
      }),
    )
    .min(1),
});

const processBodySchema = z.object({
  batchId: z.string().uuid().optional(),
  failAfter: z.number().int().positive().optional(),
});

export function createInternalJobsRouter(
  issuanceService: IssuanceService,
): Router {
  const router = Router();

  router.post("/jobs/enqueue", async (req, res, next) => {
    try {
      const parsed = enqueueBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError("Invalid enqueue payload", parsed.error.flatten());
      }
      const count = await issuanceService.enqueueCandidates(
        parsed.data.batchId,
        parsed.data.candidates,
      );
      res.status(200).json({ enqueued: count });
    } catch (err: unknown) {
      next(err);
    }
  });

  router.post("/jobs/process", async (req, res, next) => {
    try {
      const parsed = processBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ValidationError("Invalid process payload", parsed.error.flatten());
      }
      try {
        const result = await issuanceService.processPendingJobs({
          ...(parsed.data.batchId !== undefined
            ? { batchId: parsed.data.batchId }
            : {}),
          ...(parsed.data.failAfter !== undefined
            ? { failAfter: parsed.data.failAfter }
            : {}),
        });
        res.status(200).json(result);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "process_failed";
        if (/Simulated crash/i.test(message)) {
          const completed = parsed.data.batchId
            ? await issuanceService.countCompleted(parsed.data.batchId)
            : undefined;
          res.status(500).json({
            error: "SIMULATED_CRASH",
            message,
            completed,
          });
          return;
        }
        throw err;
      }
    } catch (err: unknown) {
      next(err);
    }
  });

  router.get("/jobs/:batchId/stats", async (req, res, next) => {
    try {
      const batchId = req.params.batchId!;
      const completed = await issuanceService.countCompleted(batchId);
      res.status(200).json({ batchId, completed });
    } catch (err: unknown) {
      next(err);
    }
  });

  return router;
}
