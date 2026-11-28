import { Router } from "express";
import { z } from "zod";
import { ValidationError } from "@skillpass/contracts";
import type { AuthedRequest } from "../auth/rbac.js";
import { requireRoles } from "../auth/rbac.js";
import type { ApprovalsService } from "./service.js";

const decisionBodySchema = z.object({
  decision: z.enum(["approve", "reject", "return"]),
  reason: z.string().optional(),
  expectedVersion: z.number().int().positive().optional(),
  actAsDelegatorId: z.string().uuid().optional(),
});

const overrideBodySchema = z.object({
  qualifies: z.boolean(),
  overrideReason: z.string().min(1),
});

export function createApprovalsRouter(
  approvalsService: ApprovalsService,
): Router {
  const router = Router();

  router.post(
    "/:batchId/submit",
    requireRoles("TRAINING_CENTRE"),
    async (req, res, next) => {
      try {
        const user = (req as AuthedRequest).user!;
        const batch = await approvalsService.submitBatch(
          user,
          req.params.batchId!,
        );
        res.status(200).json(batch);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/:batchId/decisions",
    requireRoles(
      "DISTRICT_OFFICER",
      "QUALITY_REVIEWER",
      "STATE_OFFICER",
      "TRAINING_CENTRE",
    ),
    async (req, res, next) => {
      try {
        const parsed = decisionBodySchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError("Invalid decision", parsed.error.flatten());
        }
        const user = (req as AuthedRequest).user!;
        const { decision, reason, expectedVersion, actAsDelegatorId } =
          parsed.data;
        const result = await approvalsService.recordDecision(user, {
          batchId: req.params.batchId!,
          decision,
          ...(reason !== undefined ? { reason } : {}),
          ...(expectedVersion !== undefined ? { expectedVersion } : {}),
          ...(actAsDelegatorId !== undefined ? { actAsDelegatorId } : {}),
        });
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/:batchId/candidates/:candidateId/override",
    requireRoles("STATE_OFFICER"),
    async (req, res, next) => {
      try {
        const parsed = overrideBodySchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError("Invalid override", parsed.error.flatten());
        }
        const user = (req as AuthedRequest).user!;
        const candidate = await approvalsService.overrideCandidate(user, {
          batchId: req.params.batchId!,
          candidateId: req.params.candidateId!,
          qualifies: parsed.data.qualifies,
          overrideReason: parsed.data.overrideReason,
        });
        res.status(200).json(candidate);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
