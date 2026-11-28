import { getWebhookRetryPollMs } from "../../common/config.js";
import type { WebhooksService } from "./service.js";

export function startWebhookRetryWorker(
  service: WebhooksService,
): () => void {
  const timer = setInterval(() => {
    void service.processDueRetries().catch(() => {
      // swallow — next poll retries
    });
  }, getWebhookRetryPollMs());

  return () => clearInterval(timer);
}
