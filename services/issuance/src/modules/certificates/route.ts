import { Router } from "express";
import { NotFoundError } from "@skillpass/contracts";
import { createReadStream } from "node:fs";
import { access } from "node:fs/promises";
import {
  assertAuthenticated,
  assertDownloadAuthorized,
  signDownloadToken,
} from "../../common/download-auth.js";
import type { CertificatesService } from "./service.js";

export function createCertificatesRouter(
  certificatesService: CertificatesService,
): Router {
  const router = Router();

  router.get("/", async (req, res, next) => {
    try {
      assertAuthenticated(
        typeof req.headers.authorization === "string"
          ? req.headers.authorization
          : undefined,
      );
      const batchId =
        typeof req.query.batchId === "string" ? req.query.batchId : "";
      if (!batchId) {
        res.status(200).json({ items: [] });
        return;
      }
      const items = await certificatesService.listForBatch(batchId);
      res.status(200).json({ items });
    } catch (err: unknown) {
      next(err);
    }
  });

  router.get("/:certNo/link", async (req, res, next) => {
    try {
      assertAuthenticated(
        typeof req.headers.authorization === "string"
          ? req.headers.authorization
          : undefined,
      );
      const certNo = String(req.params.certNo ?? "");
      const cert = await certificatesService.getByNumber(certNo);
      const signed = signDownloadToken(cert.certificateNumber);
      res.status(200).json({
        certificateNumber: cert.certificateNumber,
        token: signed.token,
        exp: signed.exp,
      });
    } catch (err: unknown) {
      next(err);
    }
  });

  router.get("/:certNo/download", async (req, res, next) => {
    try {
      const certNo = String(req.params.certNo ?? "");
      const cert = await certificatesService.getByNumber(certNo);

      const queryToken =
        typeof req.query.token === "string" ? req.query.token : undefined;
      const queryExp =
        typeof req.query.exp === "string" ? req.query.exp : undefined;
      const authorizationHeader =
        typeof req.headers.authorization === "string"
          ? req.headers.authorization
          : undefined;

      assertDownloadAuthorized({
        certificateNumber: cert.certificateNumber,
        candidateId: cert.candidateId,
        ...(queryToken !== undefined ? { queryToken } : {}),
        ...(queryExp !== undefined ? { queryExp } : {}),
        ...(authorizationHeader !== undefined
          ? { authorizationHeader }
          : {}),
      });

      try {
        await access(cert.pdfPath);
      } catch {
        throw new NotFoundError("Certificate PDF not found on disk");
      }

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${cert.certificateNumber}.pdf"`,
      );
      createReadStream(cert.pdfPath).pipe(res);
    } catch (err: unknown) {
      next(err);
    }
  });

  return router;
}

export function createInternalEventsRouter(
  certificatesService: CertificatesService,
): Router {
  const router = Router();

  router.get("/events", async (req, res, next) => {
    try {
      const afterSeq = BigInt(
        typeof req.query.afterSeq === "string" ? req.query.afterSeq : "0",
      );
      const limit = Math.min(
        Number(
          typeof req.query.limit === "string" ? req.query.limit : "500",
        ) || 500,
        500,
      );
      const events = await certificatesService.listEvents(afterSeq, limit);
      res.status(200).json({
        events: events.map((e) => ({
          seq: e.seq.toString(),
          eventId: e.eventId,
          certificateNumber: e.certificateNumber,
          eventType: e.eventType,
          aggregateVersion: e.aggregateVersion,
          payload: e.payloadJsonb,
          occurredAt: e.occurredAt.toISOString(),
        })),
      });
    } catch (err: unknown) {
      next(err);
    }
  });

  return router;
}
