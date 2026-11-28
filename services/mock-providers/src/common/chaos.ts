export type ChaosConfig = {
  whatsappFailRate: number;
  whatsappOffline: boolean;
  smsFailRate: number;
  smsOffline: boolean;
  partnerOffline: Record<string, boolean>;
  delayMs: number;
};

export type RequestLogEntry = {
  at: string;
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
  rawBody?: string | undefined;
  outcome: "ok" | "fail" | "offline";
  statusCode: number;
};

const DEFAULT_CHAOS: ChaosConfig = {
  whatsappFailRate: 0,
  whatsappOffline: false,
  smsFailRate: 0,
  smsOffline: false,
  partnerOffline: {},
  delayMs: 0,
};

let chaos: ChaosConfig = structuredClone(DEFAULT_CHAOS);
const logs: RequestLogEntry[] = [];

export function getChaos(): ChaosConfig {
  return chaos;
}

export function setChaos(partial: Partial<ChaosConfig>): ChaosConfig {
  chaos = {
    ...chaos,
    ...partial,
    partnerOffline: {
      ...chaos.partnerOffline,
      ...(partial.partnerOffline ?? {}),
    },
  };
  return chaos;
}

export function resetChaos(): void {
  chaos = structuredClone(DEFAULT_CHAOS);
  logs.length = 0;
}

export function appendLog(entry: RequestLogEntry): void {
  logs.push(entry);
}

export function getLogs(): readonly RequestLogEntry[] {
  return logs;
}

export async function applyDelay(): Promise<void> {
  if (chaos.delayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, chaos.delayMs));
  }
}

export function shouldFail(failRate: number): boolean {
  if (failRate <= 0) return false;
  if (failRate >= 1) return true;
  return Math.random() < failRate;
}
