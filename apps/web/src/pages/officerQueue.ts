import type { StreamEvent } from "../api/types";
import { eventTypeOf } from "../components/SseTerminal";
import { readTrackedBatch } from "../demo/batchMemory";

export type QueueItem = {
  id: string;
  status: string;
  candidateCount: number | null;
};

export function batchIdFromEvent(event: StreamEvent): string {
  const payloadId = event.payload?.batchId;
  if (typeof payloadId === "string" && payloadId.length > 0) return payloadId;
  const type = eventTypeOf(event);
  if (!type.startsWith("batch.")) return "";
  return String(event.aggregateId ?? "");
}

function countFrom(event: StreamEvent): number | null {
  const raw = event.payload?.itemCount;
  return typeof raw === "number" ? raw : null;
}

function statusFrom(event: StreamEvent, current: string): string {
  const type = eventTypeOf(event);
  if (type.includes("batch.submitted")) return "DISTRICT_REVIEW";
  if (type.includes("batch.approved")) return "APPROVED";
  if (type.includes("batch.escalated")) return "ESCALATED";
  if (type.includes("batch.decision")) return "DECISION_RECORDED";
  return current;
}

function applyEvent(item: QueueItem, event: StreamEvent): QueueItem {
  const count = countFrom(event);
  return {
    id: item.id,
    status: statusFrom(event, item.status),
    candidateCount: count ?? item.candidateCount,
  };
}

function upsert(items: QueueItem[], next: QueueItem): QueueItem[] {
  const index = items.findIndex((item) => item.id === next.id);
  if (index < 0) return [...items, next];
  const copy = items.slice();
  const prev = copy[index]!;
  copy[index] = {
    ...prev,
    ...next,
    candidateCount: next.candidateCount ?? prev.candidateCount,
  };
  return copy;
}

export function buildQueue(added: QueueItem[], events: StreamEvent[]): QueueItem[] {
  let items = added.slice();
  const tracked = readTrackedBatch();
  if (tracked) {
    items = upsert(items, {
      id: tracked.id,
      status: tracked.status,
      candidateCount: tracked.candidateCount,
    });
  }
  for (const event of [...events].reverse()) {
    const id = batchIdFromEvent(event);
    if (!id) continue;
    const current = items.find((item) => item.id === id) ?? {
      id,
      status: "SEEN",
      candidateCount: null,
    };
    items = upsert(items, applyEvent(current, event));
  }
  return items;
}

export function readDecisionBatch(
  value: unknown,
): { id: string; status: string; candidateCount: number } | null {
  if (!value || typeof value !== "object" || !("batch" in value)) return null;
  const batch = (value as { batch?: unknown }).batch;
  if (!batch || typeof batch !== "object") return null;
  const row = batch as { id?: unknown; status?: unknown; candidateCount?: unknown };
  if (typeof row.id !== "string" || typeof row.status !== "string") return null;
  const candidateCount = typeof row.candidateCount === "number" ? row.candidateCount : 0;
  return { id: row.id, status: row.status, candidateCount };
}
