import {
  CheckCircle2,
  Clock,
  Plus,
  RotateCcw,
  ShieldAlert,
  UserPlus,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  cancelCertificate,
  createCourseRules,
  createDelegation,
  decideBatch,
  decideCorrection,
  eventsStreamUrl,
  formatHttpError,
} from "../api/client";
import { useAuth } from "../auth/AuthContext";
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
import {
  batchIdFromEvent,
  buildQueue,
  readDecisionBatch,
  type QueueItem,
} from "./officerQueue";
import { eventTypeOf } from "../components/SseTerminal";

const OFFICER_ROLES = new Set([
  "DISTRICT_OFFICER",
  "QUALITY_REVIEWER",
  "STATE_OFFICER",
]);

type DelegationRecord = {
  delegateId: string;
  districtId: string;
  startsAt: string;
  expiresAt: string;
};

type RuleVersionRecord = {
  version: string;
  courseId: string;
  minAttendancePct: number;
  minMarksPct: number;
  requiresPractical: boolean;
  minPracticalMarks: number;
  createdAt: string;
};

export function GovernancePage() {
  const { token, user } = useAuth();
  const role = user?.role;
  const isOfficer = role ? OFFICER_ROLES.has(role) : false;
  const canDelegate = role === "DISTRICT_OFFICER" || role === "STATE_OFFICER";
  const canEditRules = role === "STATE_OFFICER" || role === "QUALITY_REVIEWER";
  const canStateActions = role === "STATE_OFFICER";

  const [batchIdInput, setBatchIdInput] = useState("");
  const [reason, setReason] = useState("");
  const [added, setAdded] = useState<QueueItem[]>([]);
  const [overrides, setOverrides] = useState<Record<string, QueueItem>>({});
  const [localQuorum, setLocalQuorum] = useState<Record<string, number>>({});
  const [banner, setBanner] = useState<{
    tone: "success" | "error" | "info";
    message: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  // Delegations list
  const [delegations, setDelegations] = useState<DelegationRecord[]>([]);
  const [delegateId, setDelegateId] = useState("");
  const [districtId, setDistrictId] = useState("district-1");
  const [startsAt, setStartsAt] = useState("");
  const [expiresAt, setExpiresAt] = useState("");

  // Course Rules history
  const [ruleHistory, setRuleHistory] = useState<RuleVersionRecord[]>([
    {
      version: "v1",
      courseId: "Seeded Default (All Courses)",
      minAttendancePct: 75,
      minMarksPct: 40,
      requiresPractical: true,
      minPracticalMarks: 40,
      createdAt: "Seed baseline",
    },
  ]);
  const [ruleCourseId, setRuleCourseId] = useState("");
  const [minAttendancePct, setMinAttendancePct] = useState(75);
  const [minMarksPct, setMinMarksPct] = useState(40);
  const [requiresPractical, setRequiresPractical] = useState(true);
  const [minPracticalMarks, setMinPracticalMarks] = useState(40);

  // State Cancel & Correction
  const [cancelCertNo, setCancelCertNo] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [correctionId, setCorrectionId] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");

  const streamUrl = useMemo(
    () => (token ? eventsStreamUrl(token) : null),
    [token],
  );
  const { events, connected } = useEventSource(
    streamUrl,
    Boolean(token && isOfficer),
  );

  const queue = useMemo(() => {
    return buildQueue(added, events).map((item) => overrides[item.id] ?? item);
  }, [added, events, overrides]);

  function quorumCountFor(id: string, status: string): number {
    const s = status.toUpperCase();
    if (
      s.includes("QUALITY") ||
      s.includes("STATE") ||
      s === "APPROVED" ||
      s === "ISSUED"
    ) {
      return 2;
    }
    const eventDecisions = events.filter(
      (e) =>
        batchIdFromEvent(e) === id &&
        eventTypeOf(e).toLowerCase().includes("decision"),
    ).length;
    return Math.min(2, Math.max(eventDecisions, localQuorum[id] ?? 0));
  }

  function addToQueue() {
    const id = batchIdInput.trim();
    if (!id) return;
    setAdded((cur) =>
      cur.some((i) => i.id === id)
        ? cur
        : [...cur, { id, status: "ADDED", candidateCount: null }],
    );
    setBatchIdInput("");
  }

  async function onDecide(id: string, decision: "approve" | "reject" | "return") {
    if (!token) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await decideBatch(
        token,
        id,
        decision,
        reason.trim() || undefined,
      );
      const updated = readDecisionBatch(res);
      if (updated) {
        const tracked = readTrackedBatch();
        if (tracked?.id === updated.id) {
          writeTrackedBatch({
            ...tracked,
            status: updated.status,
            candidateCount: updated.candidateCount,
          });
        }
        setOverrides((cur) => ({
          ...cur,
          [updated.id]: {
            id: updated.id,
            status: updated.status,
            candidateCount: updated.candidateCount,
          },
        }));
      }
      if (decision === "approve") {
        setLocalQuorum((cur) => ({
          ...cur,
          [id]: Math.min(2, (cur[id] ?? 0) + 1),
        }));
      }
      setBanner({
        tone: "success",
        message: `Batch ${id.slice(0, 8)}…: ${decision} recorded.`,
      });
    } catch (err) {
      setBanner({ tone: "error", message: formatHttpError(err, "Decision failed") });
    } finally {
      setBusy(false);
    }
  }

  async function onCreateDelegation() {
    if (!token) return;
    setBusy(true);
    setBanner(null);
    try {
      const startIso = new Date(startsAt).toISOString();
      const expIso = new Date(expiresAt).toISOString();
      await createDelegation(token, {
        delegateId: delegateId.trim(),
        districtId: districtId.trim(),
        startsAt: startIso,
        expiresAt: expIso,
      });
      setDelegations((prev) => [
        {
          delegateId: delegateId.trim(),
          districtId: districtId.trim(),
          startsAt: startIso,
          expiresAt: expIso,
        },
        ...prev,
      ]);
      setBanner({
        tone: "success",
        message: "Delegation created. Delegate officer can now act within the window.",
      });
    } catch (err) {
      setBanner({ tone: "error", message: formatHttpError(err, "Delegation failed") });
    } finally {
      setBusy(false);
    }
  }

  async function onPublishRules() {
    if (!token || !ruleCourseId.trim()) return;
    setBusy(true);
    setBanner(null);
    try {
      await createCourseRules(token, ruleCourseId.trim(), {
        minAttendancePct,
        minMarksPct,
        requiresPractical,
        minPracticalMarks,
      });
      const nextVer = `v${ruleHistory.length + 1}`;
      setRuleHistory((prev) => [
        {
          version: nextVer,
          courseId: ruleCourseId.trim(),
          minAttendancePct,
          minMarksPct,
          requiresPractical,
          minPracticalMarks,
          createdAt: new Date().toLocaleTimeString(),
        },
        ...prev,
      ]);
      setBanner({
        tone: "success",
        message: `Published immutable rule ${nextVer} for course ${ruleCourseId.trim().slice(0, 8)}….`,
      });
    } catch (err) {
      setBanner({ tone: "error", message: formatHttpError(err, "Rules publish failed") });
    } finally {
      setBusy(false);
    }
  }

  async function onCancelCert() {
    if (!token) return;
    setBusy(true);
    setBanner(null);
    try {
      await cancelCertificate(token, cancelCertNo.trim(), cancelReason.trim());
      setBanner({
        tone: "success",
        message: `Cancellation requested for ${cancelCertNo.trim()}.`,
      });
    } catch (err) {
      setBanner({ tone: "error", message: formatHttpError(err, "Cancel failed") });
    } finally {
      setBusy(false);
    }
  }

  async function onCorrectionDecide(decision: "approve" | "reject") {
    if (!token) return;
    setBusy(true);
    setBanner(null);
    try {
      await decideCorrection(
        token,
        correctionId.trim(),
        decision,
        correctionReason.trim() || undefined,
      );
      setBanner({
        tone: "success",
        message: `Correction ${decision}d.`,
      });
    } catch (err) {
      setBanner({
        tone: "error",
        message: formatHttpError(err, "Correction decision failed"),
      });
    } finally {
      setBusy(false);
    }
  }

  if (!isOfficer) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">
          Review & Governance
        </h1>
        <AlertBanner
          tone="info"
          message="Switch to District 1/2/3, Quality, or State Officer in the Role Switcher to review batches, delegate authority, or publish course rules."
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Review & Governance
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Multi-officer quorum approvals, time-boxed delegations, and immutable course rule versions.
          </p>
        </div>
        <StatusBadge
          status={connected ? "SSE CONNECTED" : "SSE IDLE"}
          tone={connected ? "emerald" : "slate"}
        />
      </div>

      {banner ? (
        <AlertBanner
          tone={banner.tone}
          message={banner.message}
          onDismiss={() => setBanner(null)}
        />
      ) : null}

      {/* Pending Batch Queue */}
      <Card
        title="Pending Batch Queue"
        subtitle="District stage requires 2/2 officer quorum before advancing to Quality & State."
      >
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
          <div className="sm:col-span-5">
            <Field label="Decision Reason (optional)">
              <input
                className={inputClass}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Note attached to Approve / Reject / Return"
              />
            </Field>
          </div>
          <div className="sm:col-span-5">
            <Field label="Add Batch UUID">
              <input
                className={`${inputClass} font-mono text-xs`}
                value={batchIdInput}
                onChange={(e) => setBatchIdInput(e.target.value)}
                placeholder="Paste Batch UUID"
              />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <button
              type="button"
              disabled={busy || !batchIdInput.trim()}
              onClick={addToQueue}
              className={`${btnSecondaryClass} w-full`}
            >
              <Plus className="h-4 w-4" />
              Add
            </button>
          </div>
        </div>

        {queue.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
            No batches in queue. Submit a batch as Centre 1 or paste a Batch UUID above.
          </p>
        ) : (
          <ul className="space-y-2.5">
            {queue.map((item) => {
              const quorum = quorumCountFor(item.id, item.status);
              return (
                <li
                  key={item.id}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 space-y-1.5">
                    <p className="truncate font-mono text-xs font-medium text-slate-900">
                      {item.id}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={item.status} />
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium ${
                          quorum >= 2
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : "border-amber-200 bg-amber-50 text-amber-800"
                        }`}
                      >
                        District Quorum: {quorum}/2
                      </span>
                      <span className="text-xs text-slate-500">
                        {item.candidateCount === null
                          ? "—"
                          : `${item.candidateCount} candidates`}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onDecide(item.id, "approve")}
                      className={btnPrimaryClass}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onDecide(item.id, "return")}
                      className={btnSecondaryClass}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Return
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onDecide(item.id, "reject")}
                      className={btnDangerClass}
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Reject
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Officer Delegation Card */}
        {canDelegate ? (
          <Card
            title="Officer Delegation"
            subtitle="Grant time-bounded acting authority to another district officer."
            action={<UserPlus className="h-4 w-4 text-indigo-600" />}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Delegate User UUID">
                <input
                  className={`${inputClass} font-mono text-xs`}
                  value={delegateId}
                  onChange={(e) => setDelegateId(e.target.value)}
                  placeholder="Account UUID from Role Switcher"
                />
              </Field>
              <Field label="District ID">
                <input
                  className={inputClass}
                  value={districtId}
                  onChange={(e) => setDistrictId(e.target.value)}
                />
              </Field>
              <Field label="Starts At">
                <input
                  type="datetime-local"
                  className={inputClass}
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                />
              </Field>
              <Field label="Expires At">
                <input
                  type="datetime-local"
                  className={inputClass}
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                />
              </Field>
            </div>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                disabled={
                  busy ||
                  !delegateId.trim() ||
                  !districtId.trim() ||
                  !startsAt ||
                  !expiresAt
                }
                onClick={() => void onCreateDelegation()}
                className={btnPrimaryClass}
              >
                Create Delegation
              </button>
            </div>

            {delegations.length > 0 ? (
              <ul className="mt-4 space-y-2 border-t border-slate-100 pt-3">
                {delegations.map((d, i) => {
                  const expired = new Date(d.expiresAt).getTime() < Date.now();
                  return (
                    <li
                      key={`${d.delegateId}-${i}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-mono text-slate-800">
                          {d.delegateId}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {d.districtId}
                        </p>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${
                          expired
                            ? "border-rose-200 bg-rose-50 text-rose-700"
                            : "border-emerald-200 bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        <Clock className="h-3 w-3" />
                        {expired
                          ? "EXPIRED"
                          : `EXP ${new Date(d.expiresAt).toLocaleDateString()}`}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </Card>
        ) : null}

        {/* Versioned Course Rules Card */}
        {canEditRules ? (
          <Card
            title="Versioned Course Rules"
            subtitle="Publish immutable pass thresholds (v1, v2…). Existing batches retain their snapshot."
          >
            <div className="space-y-3">
              <Field label="Course UUID">
                <input
                  className={`${inputClass} font-mono text-xs`}
                  value={ruleCourseId}
                  onChange={(e) => setRuleCourseId(e.target.value)}
                  placeholder="Course UUID"
                />
              </Field>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Field label="Min Attendance %">
                  <input
                    type="number"
                    className={inputClass}
                    value={minAttendancePct}
                    onChange={(e) => setMinAttendancePct(Number(e.target.value))}
                  />
                </Field>
                <Field label="Min Marks %">
                  <input
                    type="number"
                    className={inputClass}
                    value={minMarksPct}
                    onChange={(e) => setMinMarksPct(Number(e.target.value))}
                  />
                </Field>
                <Field label="Min Practical">
                  <input
                    type="number"
                    className={inputClass}
                    value={minPracticalMarks}
                    onChange={(e) => setMinPracticalMarks(Number(e.target.value))}
                  />
                </Field>
              </div>
              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={requiresPractical}
                    onChange={(e) => setRequiresPractical(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  Requires practical exam
                </label>
                <button
                  type="button"
                  disabled={busy || !ruleCourseId.trim()}
                  onClick={() => void onPublishRules()}
                  className={btnPrimaryClass}
                >
                  Publish Rule Version
                </button>
              </div>
            </div>

            <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Immutable Rule History
              </p>
              {ruleHistory.map((r) => (
                <div
                  key={`${r.version}-${r.createdAt}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <StatusBadge status={r.version} tone="indigo" />
                    <span className="font-mono text-[11px] text-slate-700">
                      Att ≥ {r.minAttendancePct}% · Marks ≥ {r.minMarksPct}% ·
                      Prac ≥ {r.minPracticalMarks}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-400">{r.createdAt}</span>
                </div>
              ))}
            </div>
          </Card>
        ) : null}
      </div>

      {/* State Officer: Cancel & Correction */}
      {canStateActions ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Card
            title="Cancel Certificate"
            subtitle="Revoke an issued certificate. Public verification will show CANCELLED."
            action={<ShieldAlert className="h-4 w-4 text-rose-600" />}
          >
            <div className="space-y-3">
              <Field label="Certificate Number">
                <input
                  className={`${inputClass} font-mono text-xs`}
                  value={cancelCertNo}
                  onChange={(e) => setCancelCertNo(e.target.value)}
                  placeholder="CERT-…"
                />
              </Field>
              <Field label="Revocation Reason">
                <input
                  className={inputClass}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                />
              </Field>
              <button
                type="button"
                disabled={busy || !cancelCertNo.trim() || !cancelReason.trim()}
                onClick={() => void onCancelCert()}
                className={btnDangerClass}
              >
                Request Cancel
              </button>
            </div>
          </Card>

          <Card
            title="Name Correction Decision"
            subtitle="Approve or reject a candidate's name correction request."
          >
            <div className="space-y-3">
              <Field label="Correction UUID">
                <input
                  className={`${inputClass} font-mono text-xs`}
                  value={correctionId}
                  onChange={(e) => setCorrectionId(e.target.value)}
                />
              </Field>
              <Field label="Decision Note (optional)">
                <input
                  className={inputClass}
                  value={correctionReason}
                  onChange={(e) => setCorrectionReason(e.target.value)}
                />
              </Field>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy || !correctionId.trim()}
                  onClick={() => void onCorrectionDecide("approve")}
                  className={btnPrimaryClass}
                >
                  Approve Correction
                </button>
                <button
                  type="button"
                  disabled={busy || !correctionId.trim()}
                  onClick={() => void onCorrectionDecide("reject")}
                  className={btnDangerClass}
                >
                  Reject
                </button>
              </div>
            </div>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
