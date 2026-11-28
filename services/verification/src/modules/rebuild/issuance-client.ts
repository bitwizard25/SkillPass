/**
 * HTTP client for issuance-service internal events API.
 * MUST stay isolated in the rebuild module — never imported by /verify routes.
 */
import { randomUUID } from "node:crypto";
import { ISSUANCE_INTERNAL_URL } from "../../common/config.js";
import type { ReplayableEvent } from "../certificates/events.js";

export type IssuanceEventsPage = {
  events: ReplayableEvent[];
  nextCursor: string | null;
};

export type IssuanceEventsClient = {
  fetchEventsPage: (cursor: string | null) => Promise<IssuanceEventsPage>;
};

type IssuanceEventDto = {
  seq: string;
  eventId: string;
  certificateNumber: string;
  eventType: string;
  aggregateVersion: number;
  payload: Record<string, unknown>;
  occurredAt: string;
};

const PAGE_LIMIT = 100;

export function createIssuanceEventsClient(
  baseUrl: string = ISSUANCE_INTERNAL_URL,
): IssuanceEventsClient {
  return {
    async fetchEventsPage(cursor: string | null): Promise<IssuanceEventsPage> {
      const url = new URL("/internal/events", baseUrl);
      url.searchParams.set("afterSeq", cursor ?? "0");
      url.searchParams.set("limit", String(PAGE_LIMIT));

      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(
          `Issuance events fetch failed: ${response.status} ${response.statusText}`,
        );
      }
      const body = (await response.json()) as {
        events?: IssuanceEventDto[];
        nextCursor?: string | null;
      };
      const raw = body.events ?? [];
      const events: ReplayableEvent[] = raw.map((e) => ({
        eventId: e.eventId,
        eventType: e.eventType,
        schemaVersion: 1,
        occurredAt: e.occurredAt,
        correlationId:
          typeof e.payload["correlationId"] === "string"
            ? (e.payload["correlationId"] as string)
            : randomUUID(),
        causationId: null,
        aggregateId: e.certificateNumber,
        aggregateVersion: e.aggregateVersion,
        payload: {
          ...e.payload,
          certificateNumber: e.certificateNumber,
        },
      }));

      const last = raw.at(-1);
      const nextCursor =
        raw.length < PAGE_LIMIT || !last ? null : last.seq;

      return { events, nextCursor };
    },
  };
}
