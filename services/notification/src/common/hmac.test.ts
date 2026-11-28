import { describe, expect, it } from "vitest";
import { signWebhookPayload, verifyWebhookSignature } from "./hmac.js";

describe("HMAC webhook helpers", () => {
  const secret = "test-secret";
  const rawBody = JSON.stringify({ type: "certificate.cancelled" });

  it("signs and verifies with timingSafeEqual path", () => {
    const now = Math.floor(Date.now() / 1000);
    const headers = signWebhookPayload(rawBody, secret, now);
    const result = verifyWebhookSignature({
      rawBody,
      timestampHeader: headers["X-SkillPass-Timestamp"],
      signatureHeader: headers["X-SkillPass-Signature"],
      secret,
      nowSeconds: now,
      maxSkewSeconds: 300,
    });
    expect(result).toEqual({ ok: true });
  });

  it("rejects replay outside timestamp skew", () => {
    const old = Math.floor(Date.now() / 1000) - 10_000;
    const headers = signWebhookPayload(rawBody, secret, old);
    const result = verifyWebhookSignature({
      rawBody,
      timestampHeader: headers["X-SkillPass-Timestamp"],
      signatureHeader: headers["X-SkillPass-Signature"],
      secret,
      nowSeconds: Math.floor(Date.now() / 1000),
      maxSkewSeconds: 60,
    });
    expect(result).toEqual({ ok: false, reason: "timestamp_skew" });
  });
});
