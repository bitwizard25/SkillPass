import { Router } from "express";
import { z } from "zod";
import { ValidationError } from "@skillpass/contracts";
import type { AuthedRequest } from "../auth/rbac.js";
import { requireRoles } from "../auth/rbac.js";
import type { DelegationsService } from "./service.js";

const createBodySchema = z.object({
  delegateId: z.string().uuid(),
  districtId: z.string().min(1),
  startsAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
});

export function createDelegationsRouter(
  delegationsService: DelegationsService,
): Router {
  const router = Router();

  router.post(
    "/",
    requireRoles("DISTRICT_OFFICER", "STATE_OFFICER"),
    async (req, res, next) => {
      try {
        const parsed = createBodySchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError(
            "Invalid delegation payload",
            parsed.error.flatten(),
          );
        }
        const user = (req as AuthedRequest).user!;
        const row = await delegationsService.createDelegation({
          actor: user,
          delegateId: parsed.data.delegateId,
          districtId: parsed.data.districtId,
          startsAt: new Date(parsed.data.startsAt),
          expiresAt: new Date(parsed.data.expiresAt),
        });
        res.status(201).json(row);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
