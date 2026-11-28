import {
  CheckCircle2,
  DatabaseBackup,
  Flame,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  cancelCertificate,
  decideBatch,
  decideCorrection,
  eventsStreamUrl,
  formatHttpError,
  getChaosLogs,
  rebuildVerificationDb,
  resetChaos,
  setChaosConfig,
} from "../api/client";
import type { AppliedChaos, ChaosLog } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { SseTerminal } from "../components/SseTerminal";
import {
  AlertBanner,
  btnDangerClass,
  btnPrimaryClass,
  btnSecondaryClass,
  Card,
  Field,
  inputClass,
  StatusBadge,
} from "../components/ui";
import { readTrackedBatch, writeTrackedBatch } from "../demo/batchMemory";
import { useEventSource } from "../hooks/useEventSource";
import { readDecisionBatch } from "./officerQueue";

function headerValue(log: ChaosLog, name: string): string {
  const headers = log.headers;
  if (!headers) return "";
  const value = headers[name];
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return "";
}

export function MissionControlPage() {
  const { token, user } = useAuth();
  const [banner, setBanner] = useState<{
    tone: "success" | "error" | "info";
    message: string;
  } | null>(null);

  // Quick pipeline actions
  const tracked = readTrackedBatch();
  const [batchId, setBatchId] = useState(tracked?.id ?? "");
  const [cancelCertNo, setCancelCertNo] = useState("");
  const [cancelReason, setCancelReason] = useState("Demo revocation");
  const [correctionId, setCorrectionId] = useState("");
  const [actionBusy, setActionBusy] = useState<string | null>(null);

  // Chaos state
  const [draft, setDraft] = useState<AppliedChaos | null>(null);
  const [applied, setApplied] = useState<AppliedChaos | null>(null);
  const [partnerId, setPartnerId] = useState("partner-alpha");
  const [logs, setLogs] = useState<ChaosLog[]>([]);
  const [chaosBusy, setChaosBusy] = useState(false);

  // Rebuild state
  const [rebuildBusy, setRebuildBusy] = useState(false);
  const [rebuildResult, setRebuildResult] = useState<{
    replayed: number;
    latencyMs: number;
  } | null>(null);

  // SSE stream & correlation filter
  const [correlationFilter, setCorrelationFilter] = useState("");
  const streamUrl = useMemo(
    () => (token ? eventsStreamUrl(token) : null),
    [token],
  );
  const { events, connected, error: sseError, clear } = useEventSource(
    streamUrl,
    Boolean(token),
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await setChaosConfig({});
        if (cancelled) return;
        setApplied(res.config);
        setDraft(res.config);
      } catch {
        // mock-providers may be stopped during chaos demo; ignore initial error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function onApproveBatch() {
    if (!token || !batchId.trim()) return;
    setActionBusy("approve");
    setBanner(null);
    try {
      const res = await decideBatch(token, batchId.trim(), "approve");
      const updated = readDecisionBatch(res);
      if (updated) {
        writeTrackedBatch({
          id: updated.id,
          status: updated.status,
          candidateCount: updated.candidateCount,
          courseId: tracked?.courseId ?? "",
        });
      }
      setBanner({
        tone: "success",
        message: `Batch ${batchId.trim().slice(0, 8)}… approved (${updated?.status ?? "recorded"}).`,
      });
    } catch (err) {
      setBanner({ tone: "error", message: formatHttpError(err, "Approve failed") });
    } finally {
      setActionBusy(null);
    }
  }

  async function onCancelCert() {
    if (!token || !cancelCertNo.trim()) return;
    setActionBusy("cancel");
    setBanner(null);
    try {
      await cancelCertificate(
        token,
        cancelCertNo.trim(),
        cancelReason.trim() || "Cancelled via Mission Control",
      );
      setBanner({
        tone: "success",
        message: `Cancellation requested for ${cancelCertNo.trim()}.`,
      });
    } catch (err) {
      setBanner({ tone: "error", message: formatHttpError(err, "Cancel failed") });
    } finally {
      setActionBusy(null);
    }
  }

  async function onApproveCorrection() {
    if (!token || !correctionId.trim()) return;
    setActionBusy("correction");
    setBanner(null);
    try {
      await decideCorrection(token, correctionId.trim(), "approve");
      setBanner({
        tone: "success",
        message: `Correction ${correctionId.trim().slice(0, 8)}… approved.`,
      });
    } catch (err) {
      setBanner({
        tone: "error",
        message: formatHttpError(err, "Correction approval failed"),
      });
    } finally {
      setActionBusy(null);
    }
  }

  async function applyChaos(nextPartial?: Partial<AppliedChaos>) {
    const target = nextPartial && draft ? { ...draft, ...nextPartial } : draft;
    if (!target) return;
    setDraft(target);
    setChaosBusy(true);
    setBanner(null);
    try {
      const res = await setChaosConfig({
        whatsappOffline: target.whatsappOffline,
        smsOffline: target.smsOffline,
        whatsappFailRate: target.whatsappFailRate,
        smsFailRate: target.smsFailRate,
        delayMs: target.delayMs,
        partnerOffline: {
          [partnerId.trim() || "partner-alpha"]: Boolean(
            target.partnerOffline[partnerId.trim() || "partner-alpha"],
          ),
        },
      });
      setApplied(res.config);
      setDraft(res.config);
      setBanner({ tone: "success", message: "Chaos switch state applied to mock-providers." });
    } catch (err) {
      setBanner({ tone: "error", message: formatHttpError(err, "Chaos update failed") });
    } finally {
      setChaosBusy(false);
    }
  }

  async function onResetChaos() {
    setChaosBusy(true);
    setBanner(null);
    try {
      const res = await resetChaos();
      setApplied(res.config);
      setDraft(res.config);
      setLogs([]);
      setBanner({ tone: "success", message: "All provider outages reset to healthy." });
    } catch (err) {
      setBanner({ tone: "error", message: formatHttpError(err, "Reset failed") });
    } finally {
      setChaosBusy(false);
    }
  }

  async function onLoadLogs() {
    setChaosBusy(true);
    setBanner(null);
    try {
      const data = await getChaosLogs();
      const list = Array.isArray(data)
        ? data
        : Array.isArray(data.logs)
          ? data.logs
          : [];
      setLogs(list);
    } catch (err) {
      setBanner({ tone: "error", message: formatHttpError(err, "Failed to load logs") });
    } finally {
      setChaosBusy(false);
    }
  }

  async function onRebuildDb() {
    setRebuildBusy(true);
    setBanner(null);
    try {
      const res = await rebuildVerificationDb();
      setRebuildResult(res);
      setBanner({
        tone: "success",
        message: `Verification DB rebuilt from issuance events (${res.replayed} replayed in ${res.latencyMs} ms).`,
      });
    } catch (err) {
      setBanner({ tone: "error", message: formatHttpError(err, "Rebuild failed") });
    } finally {
      setRebuildBusy(false);
    }
  }

  const partnerKey = partnerId.trim() || "partner-alpha";
  const partnerChecked = Boolean(draft?.partnerOffline[partnerKey]);
  const partnerApplied = applied ? Boolean(applied.partnerOffline[partnerKey]) : null;
  const filteredLogs = correlationFilter.trim()
    ? logs.filter((l) =>
        JSON.stringify(l)
          .toLowerCase()
          .includes(correlationFilter.trim().toLowerCase()),
      )
    : logs;

  return (
    <div className="space-y-5">
      {/* Page header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Mission Control
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Live pipeline actions, fault injection, verification DB rebuild, and real-time SSE telemetry.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge
            status={user ? `${user.role}` : "PUBLIC SESSION"}
            tone={user ? "indigo" : "slate"}
          />
        </div>
      </div>

      {banner ? (
        <AlertBanner
          tone={banner.tone}
          message={banner.message}
          onDismiss={() => setBanner(null)}
        />
      ) : null}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left Column: Quick Actions, Chaos Switches, Rebuild DB */}
        <div className="space-y-5 xl:col-span-6">
          {/* Active Pipeline Quick Actions */}
          <Card
            title="Active Pipeline Quick Actions"
            subtitle="Execute workflow approvals, revocations, or corrections directly from Mission Control."
            action={<Zap className="h-4 w-4 text-indigo-600" />}
          >
            {!token ? (
              <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Switch to an Officer / State role in the top-right menu to execute pipeline mutations.
              </p>
            ) : null}

            <div className="space-y-4">
              {/* Approve pending batch */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <div className="flex-1">
                    <Field label="Approve Pending Batch">
                      <input
                        className={`${inputClass} font-mono text-xs`}
                        value={batchId}
                        onChange={(e) => setBatchId(e.target.value)}
                        placeholder="Batch UUID"
                      />
                    </Field>
                  </div>
                  <button
                    type="button"
                    disabled={!token || !batchId.trim() || actionBusy !== null}
                    onClick={() => void onApproveBatch()}
                    className={btnPrimaryClass}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {actionBusy === "approve" ? "Approving…" : "Approve Batch"}
                  </button>
                </div>
              </div>

              {/* Cancel cert */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-5 sm:items-end">
                  <div className="sm:col-span-2">
                    <Field label="Cancel Certificate (State)">
                      <input
                        className={`${inputClass} font-mono text-xs`}
                        value={cancelCertNo}
                        onChange={(e) => setCancelCertNo(e.target.value)}
                        placeholder="CERT-…"
                      />
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    <Field label="Reason">
                      <input
                        className={inputClass}
                        value={cancelReason}
                        onChange={(e) => setCancelReason(e.target.value)}
                        placeholder="Reason"
                      />
                    </Field>
                  </div>
                  <button
                    type="button"
                    disabled={!token || !cancelCertNo.trim() || actionBusy !== null}
                    onClick={() => void onCancelCert()}
                    className={btnDangerClass}
                  >
                    <ShieldAlert className="h-4 w-4" />
                    {actionBusy === "cancel" ? "…" : "Cancel"}
                  </button>
                </div>
              </div>

              {/* Approve correction */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <div className="flex-1">
                    <Field label="Approve Name Correction (State)">
                      <input
                        className={`${inputClass} font-mono text-xs`}
                        value={correctionId}
                        onChange={(e) => setCorrectionId(e.target.value)}
                        placeholder="Correction UUID"
                      />
                    </Field>
                  </div>
                  <button
                    type="button"
                    disabled={!token || !correctionId.trim() || actionBusy !== null}
                    onClick={() => void onApproveCorrection()}
                    className={btnSecondaryClass}
                  >
                    <Send className="h-4 w-4" />
                    {actionBusy === "correction" ? "Approving…" : "Approve Correction"}
                  </button>
                </div>
              </div>
            </div>
          </Card>

          {/* Chaos Switches */}
          <Card
            title="Chaos Switches"
            subtitle="Inject downstream outages on mock-providers to test retry & dead-letter resilience."
            action={
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={chaosBusy}
                  onClick={() => void onLoadLogs()}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw className="h-3 w-3" />
                  Logs
                </button>
                <button
                  type="button"
                  disabled={chaosBusy}
                  onClick={() => void onResetChaos()}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset
                </button>
              </div>
            }
          >
            <div className="space-y-2.5">
              <ChaosSwitchRow
                label="WhatsApp Offline"
                description="Simulate 503 outage on WhatsApp gateway"
                checked={draft?.whatsappOffline ?? false}
                applied={applied?.whatsappOffline ?? null}
                disabled={chaosBusy || !draft}
                onToggle={(val) => void applyChaos({ whatsappOffline: val })}
              />
              <ChaosSwitchRow
                label="SMS Offline"
                description="Simulate 503 outage on SMS fallback gateway"
                checked={draft?.smsOffline ?? false}
                applied={applied?.smsOffline ?? null}
                disabled={chaosBusy || !draft}
                onToggle={(val) => void applyChaos({ smsOffline: val })}
              />
              <ChaosSwitchRow
                label={`Partner Offline (${partnerKey})`}
                description="Block partner webhook delivery"
                checked={partnerChecked}
                applied={partnerApplied}
                disabled={chaosBusy || !draft}
                onToggle={(val) =>
                  void applyChaos({
                    partnerOffline: {
                      ...(draft?.partnerOffline ?? {}),
                      [partnerKey]: val,
                    },
                  })
                }
              />
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-3">
              <Field label="Partner ID">
                <input
                  className={`${inputClass} font-mono text-xs`}
                  value={partnerId}
                  onChange={(e) => setPartnerId(e.target.value)}
                />
              </Field>
              <Field label="Delay (ms)">
                <input
                  type="number"
                  min={0}
                  className={`${inputClass} font-mono text-xs`}
                  value={draft?.delayMs ?? 0}
                  disabled={!draft}
                  onChange={(e) =>
                    setDraft((d) =>
                      d ? { ...d, delayMs: Number(e.target.value) } : d,
                    )
                  }
                />
              </Field>
              <div className="flex items-end">
                <button
                  type="button"
                  disabled={chaosBusy || !draft}
                  onClick={() => void applyChaos()}
                  className={`${btnSecondaryClass} w-full`}
                >
                  <Flame className="h-3.5 w-3.5 text-amber-600" />
                  Apply Config
                </button>
              </div>
            </div>

            {filteredLogs.length > 0 ? (
              <div className="mt-4 max-h-44 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2 font-mono text-[11px]">
                {filteredLogs.slice(0, 20).map((log, idx) => {
                  const corr = headerValue(log, "x-correlation-id");
                  return (
                    <div
                      key={`${log.at ?? idx}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 py-1.5 last:border-b-0"
                    >
                      <span className="font-medium text-slate-800">
                        {String(log.method ?? "POST")}{" "}
                        {String(log.path ?? log.channel ?? "webhook")}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-slate-500">
                          HTTP {String(log.statusCode ?? log.status ?? "—")}
                        </span>
                        {corr ? (
                          <button
                            type="button"
                            onClick={() => setCorrelationFilter(corr)}
                            className="rounded bg-indigo-50 px-1.5 py-0.5 text-indigo-700 hover:bg-indigo-100"
                          >
                            {corr.slice(0, 12)}…
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </Card>

          {/* Wipe & Rebuild Verification DB */}
          <Card
            title="Verification Read-Model Recovery"
            subtitle="Truncate verification DB + flush Redis cache, then replay all issuance events."
            action={<DatabaseBackup className="h-4 w-4 text-indigo-600" />}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                disabled={rebuildBusy}
                onClick={() => void onRebuildDb()}
                className={btnPrimaryClass}
              >
                <DatabaseBackup className="h-4 w-4" />
                {rebuildBusy
                  ? "Rebuilding Verification DB…"
                  : "Wipe & Rebuild Verification DB"}
              </button>

              {rebuildResult ? (
                <div className="flex items-center gap-2">
                  <StatusBadge
                    status={`${rebuildResult.latencyMs} ms`}
                    tone="emerald"
                  />
                  <span className="font-mono text-xs text-slate-600">
                    {rebuildResult.replayed} events replayed
                  </span>
                </div>
              ) : (
                <span className="font-mono text-xs text-slate-400">
                  Ready for replay
                </span>
              )}
            </div>
          </Card>
        </div>

        {/* Right Column: Live SSE Event Timeline */}
        <div className="xl:col-span-6">
          <SseTerminal
            events={events}
            connected={connected}
            sseError={sseError}
            correlationFilter={correlationFilter}
            onCorrelationFilter={setCorrelationFilter}
            onClear={clear}
          />
        </div>
      </div>
    </div>
  );
}

function ChaosSwitchRow({
  label,
  description,
  checked,
  applied,
  disabled,
  onToggle,
}: {
  label: string;
  description: string;
  checked: boolean;
  applied: boolean | null;
  disabled: boolean;
  onToggle: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <p className="text-xs font-semibold text-slate-900">{label}</p>
          {applied !== null ? (
            <StatusBadge
              status={applied ? "OFFLINE" : "ONLINE"}
              tone={applied ? "rose" : "emerald"}
            />
          ) : null}
        </div>
        <p className="mt-0.5 text-[11px] text-slate-500">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onToggle(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
          checked ? "bg-rose-600" : "bg-slate-300"
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
            checked ? "translate-x-6" : "translate-x-1"
          }`}
        />
      </button>
    </div>
  );
}
