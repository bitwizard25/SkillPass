import { createHmac, timingSafeEqual } from "node:crypto";
import { getHmacMaxSkewSeconds, getWebhookHmacSecret } from "./config.js";

export type SignedWebhookHeaders = {
  "X-SkillPass-Timestamp": string;
  "X-SkillPass-Signature": string;
};

export function signWebhookPayload(
  rawBody: string,
  secret: string = getWebhookHmacSecret(),
  timestampSeconds: number = Math.floor(Date.now() / 1000),
): SignedWebhookHeaders {
  const ts = String(timestampSeconds);
  const digest = createHmac("sha256", secret)
    .update(`${ts}.${rawBody}`)
    .digest("hex");
  return {
    "X-SkillPass-Timestamp": ts,
    "X-SkillPass-Signature": `t=${ts},v1=${digest}`,
  };
}

export type VerifyWebhookResult =
  | { ok: true }
  | { ok: false; reason: string };

/**
 * Verifies SkillPass webhook HMAC using timing-safe comparison and
 * rejects timestamps outside maxSkewSeconds to prevent replay attacks.
 */
export function verifyWebhookSignature(input: {
  rawBody: string;
  timestampHeader: string | undefined;
  signatureHeader: string | undefined;
  secret?: string;
  nowSeconds?: number;
  maxSkewSeconds?: number;
}): VerifyWebhookResult {
  const secret = input.secret ?? getWebhookHmacSecret();
  const maxSkew = input.maxSkewSeconds ?? getHmacMaxSkewSeconds();
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);

  if (!input.timestampHeader || !input.signatureHeader) {
    return { ok: false, reason: "missing_headers" };
  }

  const ts = Number(input.timestampHeader);
  if (!Number.isFinite(ts)) {
    return { ok: false, reason: "invalid_timestamp" };
  }

  if (Math.abs(now - ts) > maxSkew) {
    return { ok: false, reason: "timestamp_skew" };
  }

  const match = /^t=(\d+),v1=([0-9a-f]+)$/i.exec(input.signatureHeader);
  if (!match) {
    return { ok: false, reason: "invalid_signature_format" };
  }

  const signedTs = match[1]!;
  const providedHex = match[2]!;
  if (signedTs !== input.timestampHeader) {
    return { ok: false, reason: "timestamp_mismatch" };
  }

  const expectedHex = createHmac("sha256", secret)
    .update(`${signedTs}.${input.rawBody}`)
    .digest("hex");

  const provided = Buffer.from(providedHex, "utf8");
  const expected = Buffer.from(expectedHex, "utf8");
  if (provided.length !== expected.length) {
    return { ok: false, reason: "signature_mismatch" };
  }

  if (!timingSafeEqual(provided, expected)) {
    return { ok: false, reason: "signature_mismatch" };
  }

  return { ok: true };
}
