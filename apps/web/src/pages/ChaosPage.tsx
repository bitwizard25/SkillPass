import { useEffect, useMemo, useState } from "react";
import {
  eventsStreamUrl,
  getChaosLogs,
  resetChaos,
  setChaosConfig,
} from "../api/client";
import type { AppliedChaos, ChaosLog, StreamEvent } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { EventFeed } from "../components/EventFeed";
import {
  btnClass,
  btnSecondaryClass,
  Field,
  inputClass,
  Message,
  PageShell,
  Section,
  StatusPill,
} from "../components/Message";
import { useEventSource } from "../hooks/useEventSource";

function headerValue(log: ChaosLog, name: string): string {
  const headers = log.headers;
  if (!headers) return "";
  const value = headers[name];
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return "";
}

function logCorrelation(log: ChaosLog): string {
  return headerValue(log, "x-correlation-id");
}

function logTime(log: ChaosLog): string {
  if (typeof log.at !== "string") return "—";
  const parsed = new Date(log.at);
  if (Number.isNaN(parsed.getTime())) return log.at;
  return parsed.toLocaleString();
}

function matchesNeedle(value: unknown, needle: string): boolean {
  if (!needle) return true;
  return JSON.stringify(value).toLowerCase().includes(needle);
}

export function ChaosPage() {
  const { token } = useAuth();
  const [draft, setDraft] = useState<AppliedChaos | null>(null);
  const [applied, setApplied] = useState<AppliedChaos | null>(null);
  const [partnerId, setPartnerId] = useState("partner-alpha");
  const [logs, setLogs] = useState<ChaosLog[]>([]);
  const [correlationId, setCorrelationId] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const streamUrl = useMemo(() => (token ? eventsStreamUrl(token) : null), [token]);
  const { events, connected, clear } = useEventSource(streamUrl, Boolean(token));
  const needle = correlationId.trim().toLowerCase();
  const filteredLogs = logs.filter((log) => matchesNeedle(log, needle));
  const filteredEvents = events.filter((event) => matchesNeedle(event, needle));

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await setChaosConfig({});
        if (cancelled) return;
        setApplied(result.config);
        setDraft(result.config);
      } catch (error) {
        if (!cancelled) {
          setErr(error instanceof Error ? error.message : "Could not read outage state");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function patch(partial: Partial<AppliedChaos>) {
    setDraft((current) => (current ? { ...current, ...partial } : current));
  }

  async function applyConfig() {
    if (!draft) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const result = await setChaosConfig({
        whatsappOffline: draft.whatsappOffline,
        smsOffline: draft.smsOffline,
        whatsappFailRate: draft.whatsappFailRate,
        smsFailRate: draft.smsFailRate,
        delayMs: draft.delayMs,
        partnerOffline: { [partnerId.trim() || "partner-alpha"]: partnerOfflineDraft(draft, partnerId) },
      });
      setApplied(result.config);
      setDraft(result.config);
      setMsg("Outage settings applied. Toggles now match the mock providers.");
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Failed to set chaos config");
    } finally {
      setBusy(false);
    }
  }

  async function loadLogs() {
    setBusy(true);
    setErr(null);
    try {
      const data = await getChaosLogs();
      const list = Array.isArray(data) ? data : Array.isArray(data.logs) ? data.logs : [];
      setLogs(list);
      setMsg(`Loaded ${list.length} provider logs.`);
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Failed to load chaos logs");
    } finally {
      setBusy(false);
    }
  }

  async function onReset() {
    setBusy(true);
    setErr(null);
    try {
      const result = await resetChaos();
      setApplied(result.config);
      setDraft(result.config);
      setLogs([]);
      setMsg("Outages reset. WhatsApp, SMS, and partners are on.");
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Reset failed");
    } finally {
      setBusy(false);
    }
  }

  const partnerOn = draft ? partnerOfflineDraft(draft, partnerId) : false;
  const partnerApplied = applied ? Boolean(applied.partnerOffline[partnerId.trim()]) : null;

  return (
    <PageShell
      title="Chaos & Trace"
      lede="Next: set an outage, then filter provider logs by correlation id."
    >
      {msg ? <Message tone="ok">{msg}</Message> : null}
      {err ? <Message tone="error">{err}</Message> : null}
      <Section
        title="Provider outages"
        hint="Each switch shows the applied state. Flip it, then apply. On means that channel is offline."
        emphasis
      >
        <Toggle
          label="WhatsApp offline"
          checked={draft?.whatsappOffline ?? false}
          applied={applied?.whatsappOffline ?? null}
          disabled={busy || !draft}
          onChange={(value) => patch({ whatsappOffline: value })}
        />
        <Toggle
          label="SMS offline"
          checked={draft?.smsOffline ?? false}
          applied={applied?.smsOffline ?? null}
          disabled={busy || !draft}
          onChange={(value) => patch({ smsOffline: value })}
        />
        <Toggle
          label="Partner offline"
          checked={partnerOn}
          applied={partnerApplied}
          disabled={busy || !draft}
          onChange={(value) =>
            patch({
              partnerOffline: {
                ...(draft?.partnerOffline ?? {}),
                [partnerId.trim() || "partner-alpha"]: value,
              },
            })
          }
        />
        <button type="button" className={btnClass} disabled={busy || !draft} aria-busy={busy} onClick={() => void applyConfig()}>
          Apply outage settings
        </button>
      </Section>

      <Section title="Fail rate and delay" hint="0 means never fail. 1 means every send fails. Delay is added before the mock responds.">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="WhatsApp fail rate" hint="0 to 1">
            <input type="number" step="0.1" min={0} max={1} className={inputClass} value={draft?.whatsappFailRate ?? 0} disabled={!draft} onChange={(event) => patch({ whatsappFailRate: Number(event.target.value) })} />
          </Field>
          <Field label="SMS fail rate" hint="0 to 1">
            <input type="number" step="0.1" min={0} max={1} className={inputClass} value={draft?.smsFailRate ?? 0} disabled={!draft} onChange={(event) => patch({ smsFailRate: Number(event.target.value) })} />
          </Field>
          <Field label="Partner ID" hint="Which partner the partner switch applies to.">
            <input className={inputClass} value={partnerId} onChange={(event) => setPartnerId(event.target.value)} />
          </Field>
          <Field label="Delay (ms)">
            <input type="number" min={0} className={inputClass} value={draft?.delayMs ?? 0} disabled={!draft} onChange={(event) => patch({ delayMs: Number(event.target.value) })} />
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnSecondaryClass} disabled={busy} onClick={() => void loadLogs()}>
            Load provider logs
          </button>
          <button type="button" className={btnSecondaryClass} disabled={busy} onClick={() => void onReset()}>
            Reset outages
          </button>
        </div>
      </Section>

      <Section title="Provider logs" hint="Filter matches the correlation id header or any text in the log.">
        <Field label="Correlation id">
          <input className={`${inputClass} font-mono`} value={correlationId} onChange={(event) => setCorrelationId(event.target.value)} placeholder="Paste a correlation id" />
        </Field>
        <LogList logs={filteredLogs} />
      </Section>

      <Section title="Live events" hint={token ? "Signed-in stream." : "Sign in with the role bar to open the event stream."}>
        <div className="flex items-center justify-between gap-2">
          <StatusPill>{connected ? "Connected" : "Disconnected"}</StatusPill>
          <button type="button" className={btnSecondaryClass} onClick={clear}>
            Clear
          </button>
        </div>
        <EventFeed events={filteredEvents as StreamEvent[]} empty="No events for this correlation id." />
      </Section>
    </PageShell>
  );
}

function partnerOfflineDraft(config: AppliedChaos, partnerId: string): boolean {
  return Boolean(config.partnerOffline[partnerId.trim() || "partner-alpha"]);
}

function Toggle({
  label,
  checked,
  applied,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  applied: boolean | null;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  const appliedLabel = applied === null ? "Unknown" : applied ? "On" : "Off";
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border border-rule bg-paper px-3 py-2">
      <p className="text-sm font-semibold">{label}</p>
      <p className="text-xs text-note">Applied: {appliedLabel}</p>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`min-w-16 rounded-sm px-3 py-1.5 text-sm font-semibold disabled:opacity-50 ${
          checked ? "bg-seal text-field" : "border border-ink/30 bg-field text-ink"
        }`}
      >
        {checked ? "On" : "Off"}
      </button>
    </div>
  );
}

function LogList({ logs }: { logs: ChaosLog[] }) {
  if (logs.length === 0) {
    return (
      <p className="text-sm text-note">
        No logs for this filter. Load provider logs after a WhatsApp or SMS send.
      </p>
    );
  }
  return (
    <ul className="max-h-96 space-y-2 overflow-y-auto">
      {logs.map((log, index) => (
        <li key={`${log.at ?? "log"}-${index}`} className="border border-rule bg-paper px-3 py-2 text-sm">
          <p className="font-semibold">
            {String(log.method ?? "POST")} {String(log.path ?? log.channel ?? "request")}
          </p>
          <p className="mt-1 text-note">
            {logTime(log)} · status {String(log.statusCode ?? log.status ?? "—")} ·{" "}
            {String(log.outcome ?? "logged")}
          </p>
          <p className="mt-1 break-all font-mono text-xs">
            {logCorrelation(log) || "No correlation id"}
          </p>
        </li>
      ))}
    </ul>
  );
}
