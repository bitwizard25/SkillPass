import { Router } from "express";
import type { CertificatesService } from "./service.js";

export function createVerifyRouter(
  certificatesService: CertificatesService,
): Router {
  const router = Router();

  router.get("/:certNo", async (req, res, next) => {
    try {
      const certNo = req.params.certNo;
      if (!certNo) {
        res.status(400).json({ error: "VALIDATION_ERROR", message: "certNo required" });
        return;
      }
      const result = await certificatesService.verifyPublic(certNo);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
