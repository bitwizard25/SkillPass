import { Filter, Terminal, Trash2, X } from "lucide-react";
import type { StreamEvent } from "../api/types";

export function eventTypeOf(event: StreamEvent): string {
  return String(event.eventType ?? event.type ?? "event");
}

export function inferServiceBadge(event: StreamEvent): string {
  const explicit = event.service ?? event.source;
  if (typeof explicit === "string" && explicit.length > 0) return explicit;
  const type = eventTypeOf(event).toLowerCase();
  if (type.startsWith("batch.") || type.startsWith("correction.") || type.startsWith("delegation.")) {
    return "workflow";
  }
  if (type.startsWith("certificate.") || type.startsWith("cert.")) {
    return "issuance";
  }
  if (type.startsWith("verify.") || type.startsWith("partner.")) {
    return "verification";
  }
  if (type.startsWith("notification.") || type.startsWith("whatsapp.") || type.startsWith("sms.")) {
    return "notification";
  }
  return "event";
}

export function certNumberFromEvent(event: StreamEvent): string | null {
  const payload = event.payload;
  if (payload && typeof payload === "object") {
    const candidate =
      payload.certificateNumber ?? payload.certNo ?? payload.replacedByNumber;
    if (typeof candidate === "string" && candidate.length > 0) return candidate;
  }
  if (typeof event.certificateNumber === "string" && event.certificateNumber.length > 0) {
    return event.certificateNumber;
  }
  return null;
}

export function eventTimeShort(event: StreamEvent): string {
  const raw = event.occurredAt ?? event.receivedAt;
  if (typeof raw !== "string" || raw.length === 0) return "--:--:--";
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toLocaleTimeString([], {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function SseTerminal({
  events,
  connected,
  sseError,
  correlationFilter,
  onCorrelationFilter,
  onClear,
  emptyMessage = "Listening for domain events… trigger an action on the left to watch the pipeline.",
}: {
  events: StreamEvent[];
  connected: boolean;
  sseError?: string | null;
  correlationFilter: string;
  onCorrelationFilter: (value: string) => void;
  onClear: () => void;
  emptyMessage?: string;
}) {
  const needle = correlationFilter.trim().toLowerCase();
  const visible = needle
    ? events.filter((e) =>
        JSON.stringify(e).toLowerCase().includes(needle),
      )
    : events;

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-950 text-slate-100 shadow-sm">
      {/* Terminal header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/70 px-4 py-3">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-manila" />
          <span className="text-xs font-semibold tracking-wide text-slate-200">
            Live SSE Event Timeline
          </span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-mono text-[10px] font-medium ${
              connected
                ? "bg-emerald-500/15 text-emerald-400"
                : "bg-slate-800 text-slate-400"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                connected ? "bg-emerald-400 animate-pulse" : "bg-slate-500"
              }`}
            />
            {connected ? "STREAMING" : "IDLE"}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Filter className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
            <input
              type="text"
              value={correlationFilter}
              onChange={(e) => onCorrelationFilter(e.target.value)}
              placeholder="Filter correlationId…"
              className="h-7 w-44 rounded-sm border border-rule bg-ink pl-7 pr-6 font-mono text-[11px] text-field placeholder:text-manila/60"
            />
            {correlationFilter ? (
              <button
                type="button"
                onClick={() => onCorrelationFilter("")}
                aria-label="Clear filter"
                className="absolute right-1.5 top-1.5 rounded text-slate-400 hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClear}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 text-[11px] font-medium text-slate-300 hover:bg-slate-800"
          >
            <Trash2 className="h-3 w-3" />
            Clear
          </button>
        </div>
      </div>

      {sseError ? (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 font-mono text-[11px] text-amber-300">
          {sseError}
        </div>
      ) : null}

      {/* Event list */}
      <div className="max-h-[600px] min-h-[360px] flex-1 overflow-y-auto p-3 font-mono text-xs">
        {visible.length === 0 ? (
          <div className="flex h-full min-h-[280px] items-center justify-center text-center text-slate-500">
            <p className="max-w-xs text-xs leading-relaxed">{emptyMessage}</p>
          </div>
        ) : (
          <ul className="space-y-1.5">
            {visible.map((event, idx) => {
              const type = eventTypeOf(event);
              const service = inferServiceBadge(event);
              const certNo = certNumberFromEvent(event);
              const corrId = event.correlationId
                ? String(event.correlationId)
                : null;
              return (
                <li
                  key={`${String(event.eventId ?? idx)}-${idx}`}
                  className="rounded-lg border border-slate-800/80 bg-slate-900/60 px-3 py-2 transition-colors hover:border-slate-700"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-slate-500">
                        {eventTimeShort(event)}
                      </span>
                      <span className="rounded-sm bg-manila/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-manila">
                        {service}
                      </span>
                      <span className="font-semibold text-emerald-300">
                        {type}
                      </span>
                    </div>
                    {certNo ? (
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-amber-300">
                        {certNo}
                      </span>
                    ) : null}
                  </div>
                  {corrId ? (
                    <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400">
                      <span>corr:</span>
                      <button
                        type="button"
                        onClick={() =>
                          onCorrelationFilter(
                            correlationFilter === corrId ? "" : corrId,
                          )
                        }
                        title="Click to filter by correlationId"
                        className="truncate rounded px-1 py-0.5 text-left text-sky-300 underline decoration-sky-500/40 underline-offset-2 hover:bg-slate-800"
                      >
                        {corrId}
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
