import { Router } from "express";
import { z } from "zod";
import { ValidationError } from "@skillpass/contracts";
import type { RequestWithContext } from "@skillpass/contracts";
import type { AuthedRequest } from "../auth/rbac.js";
import { requireRoles } from "../auth/rbac.js";
import type { CorrectionsService } from "./service.js";

const cancelBodySchema = z.object({
  reason: z.string().min(1),
});

const submitBodySchema = z.object({
  certNo: z.string().min(1),
  correctedName: z.string().min(1),
  reason: z.string().min(1),
  certificateId: z.string().uuid().optional(),
});

const decideBodySchema = z.object({
  decision: z.enum(["approve", "reject"]),
  reason: z.string().optional(),
});

export function createCorrectionsRouter(
  correctionsService: CorrectionsService,
): Router {
  const router = Router();

  router.post("/", requireRoles("CANDIDATE"), async (req, res, next) => {
    try {
      const parsed = submitBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(
          "Invalid correction payload",
          parsed.error.flatten(),
        );
      }
      const user = (req as AuthedRequest).user!;
      const { certNo, correctedName, reason, certificateId } = parsed.data;
      const correction = await correctionsService.submitCorrection(user, {
        certNo,
        correctedName,
        reason,
        ...(certificateId !== undefined ? { certificateId } : {}),
      });
      res.status(201).json(correction);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/:id/decide",
    requireRoles("STATE_OFFICER"),
    async (req, res, next) => {
      try {
        const parsed = decideBodySchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError(
            "Invalid decision payload",
            parsed.error.flatten(),
          );
        }
        const user = (req as AuthedRequest).user!;
        const correlationId = (req as RequestWithContext).correlationId;
        const { decision, reason } = parsed.data;
        const correction = await correctionsService.decideCorrection(user, {
          correctionId: req.params.id!,
          decision,
          ...(reason !== undefined ? { reason } : {}),
          ...(correlationId !== undefined ? { correlationId } : {}),
        });
        res.status(200).json(correction);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

export function createCertificateCancelRouter(
  correctionsService: CorrectionsService,
): Router {
  const router = Router();

  router.post(
    "/:certNo/cancel",
    requireRoles("STATE_OFFICER"),
    async (req, res, next) => {
      try {
        const parsed = cancelBodySchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError(
            "Invalid cancel payload",
            parsed.error.flatten(),
          );
        }
        const user = (req as AuthedRequest).user!;
        const correlationId = (req as RequestWithContext).correlationId;
        const cancellation = await correctionsService.requestCancel(user, {
          certNo: decodeURIComponent(req.params.certNo!),
          reason: parsed.data.reason,
          correlationId,
        });
        res.status(201).json(cancellation);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
