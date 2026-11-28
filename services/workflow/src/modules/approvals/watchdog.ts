import {
  SLA_CHECK_INTERVAL_MS,
} from "../../common/config.js";
import { createLogger } from "@skillpass/contracts";
import type { ApprovalsService } from "./service.js";

const logger = createLogger({ name: "sla-watchdog" });

export function startSlaWatchdog(approvalsService: ApprovalsService): () => void {
  const timer = setInterval(() => {
    void approvalsService.runSlaWatchdogOnce().catch((err: unknown) => {
      logger.error({ err }, "SLA watchdog tick failed");
    });
  }, SLA_CHECK_INTERVAL_MS);

  return () => clearInterval(timer);
}
