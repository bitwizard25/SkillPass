import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    env: {
      NOTIFICATION_PORT: "4004",
      MOCK_PROVIDERS_URL: "http://127.0.0.1:4010",
      WHATSAPP_URL: "http://127.0.0.1:4010/whatsapp/send",
      SMS_URL: "http://127.0.0.1:4010/sms/send",
      WEBHOOK_RETRY_BASE_MS: "50",
      DELIVERY_RETRY_BASE_MS: "10",
      WEBHOOK_HMAC_SECRET: "skillpass-webhook-dev-secret",
    },
  },
});
