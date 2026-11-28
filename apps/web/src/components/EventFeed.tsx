import type { StreamEvent } from "../api/types";

export function eventTypeOf(event: StreamEvent): string {
  return String(event.eventType ?? event.type ?? "event");
}

export function eventTime(event: StreamEvent): string {
  const raw = event.occurredAt ?? event.receivedAt;
  if (typeof raw !== "string" || raw.length === 0) return "—";
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toLocaleString();
}

export function EventFeed({
  events,
  empty,
}: {
  events: StreamEvent[];
  empty: string;
}) {
  if (events.length === 0) {
    return <p className="text-sm text-note">{empty}</p>;
  }
  return (
    <ul className="max-h-96 space-y-2 overflow-y-auto">
      {events.map((event, index) => (
        <li
          key={`${String(event.eventId ?? index)}-${index}`}
          className="border border-rule bg-field px-3 py-2"
        >
          <p className="text-sm font-semibold text-ink">{eventTypeOf(event)}</p>
          <p className="mt-1 break-all font-mono text-xs text-ink">
            {String(event.correlationId ?? "—")}
          </p>
          <p className="mt-1 text-xs text-note">{eventTime(event)}</p>
        </li>
      ))}
    </ul>
  );
}
