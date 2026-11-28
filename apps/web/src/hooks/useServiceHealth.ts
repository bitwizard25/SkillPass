import { useEffect, useState } from "react";
import { checkServiceHealth } from "../api/client";
import type { ServiceHealthKey, ServiceHealthStatus } from "../api/types";

const SERVICES: ReadonlyArray<{ key: ServiceHealthKey; label: string }> = [
  { key: "workflow", label: "workflow" },
  { key: "issuance", label: "issuance" },
  { key: "verification", label: "verification" },
  { key: "notification", label: "notification" },
  { key: "mock-providers", label: "mock" },
];

export function useServiceHealth(intervalMs = 2000): ServiceHealthStatus[] {
  const [statuses, setStatuses] = useState<ServiceHealthStatus[]>(() =>
    SERVICES.map((s) => ({
      key: s.key,
      label: s.label,
      up: null,
      latencyMs: null,
    })),
  );

  useEffect(() => {
    let cancelled = false;

    async function poll() {
      const results = await Promise.all(
        SERVICES.map(async (s) => {
          const res = await checkServiceHealth(s.key);
          return {
            key: s.key,
            label: s.label,
            up: res.up,
            latencyMs: res.latencyMs,
          };
        }),
      );
      if (!cancelled) {
        setStatuses(results);
      }
    }

    void poll();
    const id = window.setInterval(() => {
      void poll();
    }, intervalMs);

    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [intervalMs]);

  return statuses;
}
