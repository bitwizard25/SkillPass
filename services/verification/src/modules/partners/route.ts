import { Router } from "express";
import { z } from "zod";
import { ValidationError } from "@skillpass/contracts";
import { BULK_VERIFY_MAX_CERTS } from "../../common/config.js";
import { RateLimitExceededError } from "./rate-limit.js";
import type { PartnersService } from "./service.js";

const bulkBodySchema = z.object({
  certificateNumbers: z
    .array(z.string().min(1))
    .min(1)
    .max(BULK_VERIFY_MAX_CERTS),
});

export function createPartnerVerifyRouter(
  partnersService: PartnersService,
): Router {
  const router = Router();

  router.post("/bulk", async (req, res, next) => {
    try {
      const apiKeyHeader = req.header("X-API-Key") ?? undefined;
      const partner = await partnersService.authenticate(apiKeyHeader);

      const parsed = bulkBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(
          "Invalid bulk verify payload",
          parsed.error.flatten(),
        );
      }

      const result = await partnersService.bulkVerify(
        partner,
        parsed.data.certificateNumbers,
      );
      res.status(200).json(result);
    } catch (err) {
      if (err instanceof RateLimitExceededError) {
        res.setHeader("Retry-After", String(err.retryAfterSeconds));
        res.status(429).json({
          error: "RATE_LIMITED",
          message: err.message,
          retryAfter: err.retryAfterSeconds,
        });
        return;
      }
      next(err);
    }
  });

  return router;
}
