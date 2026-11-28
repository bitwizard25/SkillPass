import { useEffect, useRef, useState } from "react";
import type { StreamEvent } from "../api/types";

export function useEventSource(
  url: string | null,
  enabled: boolean,
): {
  events: StreamEvent[];
  connected: boolean;
  error: string | null;
  clear: () => void;
} {
  const [events, setEvents] = useState<StreamEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const esRef = useRef<EventSource | null>(null);

  useEffect(() => {
    if (!enabled || !url) {
      esRef.current?.close();
      esRef.current = null;
      setConnected(false);
      return;
    }

    const es = new EventSource(url);
    esRef.current = es;
    setError(null);

    es.onopen = () => {
      setConnected(true);
      setError(null);
    };

    es.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data) as StreamEvent;
        const receivedAt = new Date().toISOString();
        setEvents((prev) => [{ ...parsed, receivedAt }, ...prev].slice(0, 200));
      } catch {
        setEvents((prev) =>
          [
            {
              eventType: "raw",
              payload: { data: msg.data },
            },
            ...prev,
          ].slice(0, 200),
        );
      }
    };

    es.onerror = () => {
      setConnected(false);
      setError("SSE disconnected or unauthorized (EventSource cannot send Bearer headers).");
    };

    return () => {
      es.close();
      esRef.current = null;
      setConnected(false);
    };
  }, [url, enabled]);

  return {
    events,
    connected,
    error,
    clear: () => setEvents([]),
  };
}
