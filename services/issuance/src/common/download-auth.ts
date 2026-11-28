import { createHmac, timingSafeEqual } from "node:crypto";
import jwt from "jsonwebtoken";
import { ForbiddenError, ValidationError } from "@skillpass/contracts";
import {
  DOWNLOAD_HMAC_SECRET,
  DOWNLOAD_TOKEN_TTL_SECONDS,
  JWT_SECRET,
} from "./config.js";

export type CandidateJwtClaims = {
  sub: string;
  candidateId?: string;
  role?: string;
};

const STAFF_DOWNLOAD_ROLES = new Set(["STATE_OFFICER", "TRAINING_CENTRE"]);

export function signDownloadToken(
  certificateNumber: string,
  ttlSeconds = DOWNLOAD_TOKEN_TTL_SECONDS,
): { token: string; exp: number } {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const token = createHmac("sha256", DOWNLOAD_HMAC_SECRET)
    .update(`${certificateNumber}:${exp}`)
    .digest("hex");
  return { token, exp };
}

export function verifyDownloadHmac(
  certificateNumber: string,
  token: string,
  expRaw: string,
): void {
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) {
    throw new ForbiddenError("Download token expired or invalid");
  }
  const expected = createHmac("sha256", DOWNLOAD_HMAC_SECRET)
    .update(`${certificateNumber}:${exp}`)
    .digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(token, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new ForbiddenError("Invalid download token");
  }
}

export function verifyCandidateJwt(
  authorizationHeader: string | undefined,
  expectedCandidateId: string,
): void {
  if (!authorizationHeader?.startsWith("Bearer ")) {
    throw new ForbiddenError("Missing candidate authorization");
  }
  const token = authorizationHeader.slice("Bearer ".length).trim();
  if (!token) {
    throw new ForbiddenError("Missing candidate authorization");
  }

  let claims: CandidateJwtClaims;
  try {
    claims = jwt.verify(token, JWT_SECRET) as CandidateJwtClaims;
  } catch {
    throw new ForbiddenError("Invalid candidate token");
  }

  const candidateId = claims.candidateId ?? claims.sub;
  if (!candidateId || candidateId !== expectedCandidateId) {
    throw new ForbiddenError("Candidate does not own this certificate");
  }
}

export function assertAuthenticated(
  authorizationHeader: string | undefined,
): CandidateJwtClaims {
  if (!authorizationHeader?.startsWith("Bearer ")) {
    throw new ForbiddenError("Missing bearer token");
  }
  const token = authorizationHeader.slice("Bearer ".length).trim();
  try {
    return jwt.verify(token, JWT_SECRET) as CandidateJwtClaims;
  } catch {
    throw new ForbiddenError("Invalid or expired token");
  }
}

export function assertDownloadAuthorized(options: {
  certificateNumber: string;
  candidateId: string;
  queryToken?: string | undefined;
  queryExp?: string | undefined;
  authorizationHeader?: string | undefined;
}): void {
  const { queryToken, queryExp, authorizationHeader } = options;

  if (queryToken && queryExp) {
    verifyDownloadHmac(options.certificateNumber, queryToken, queryExp);
    return;
  }

  if (authorizationHeader) {
    const claims = assertAuthenticated(authorizationHeader);
    if (claims.role && STAFF_DOWNLOAD_ROLES.has(claims.role)) {
      return;
    }
    verifyCandidateJwt(authorizationHeader, options.candidateId);
    return;
  }

  throw new ForbiddenError("Download requires a valid token or candidate JWT");
}

export function signCandidateJwt(
  candidateId: string,
  expiresInSeconds = 3600,
): string {
  if (!candidateId) {
    throw new ValidationError("candidateId required");
  }
  return jwt.sign({ candidateId, sub: candidateId, role: "CANDIDATE" }, JWT_SECRET, {
    expiresIn: expiresInSeconds,
  });
}
