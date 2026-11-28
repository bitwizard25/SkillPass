import { useCallback, useEffect, useMemo, useState } from "react";
import {
  cancelCertificate,
  createCourseRules,
  createDelegation,
  decideBatch,
  decideCorrection,
  formatHttpError,
  listBatches,
} from "../api/client";
import { useAuth } from "../auth/AuthContext";
import {
  btnClass,
  btnDangerClass,
  btnSecondaryClass,
  Field,
  inputClass,
  Message,
  PageShell,
  Section,
  StatusPill,
} from "../components/Message";
import { IssuedCertificates } from "../components/IssuedCertificates";
import { readTrackedBatch, writeTrackedBatch } from "../demo/batchMemory";
import {
  buildQueue,
  readDecisionBatch,
  type QueueItem,
} from "./officerQueue";

const OFFICER_ROLES = new Set([
  "DISTRICT_OFFICER",
  "QUALITY_REVIEWER",
  "STATE_OFFICER",
]);

function failureText(error: unknown, fallback: string): string {
  return formatHttpError(error, fallback);
}

function canActOn(role: string, status: string): boolean {
  if (role === "DISTRICT_OFFICER") return status === "DISTRICT_REVIEW";
  if (role === "QUALITY_REVIEWER") return status === "QUALITY_REVIEW";
  if (role === "STATE_OFFICER") return status === "STATE_REVIEW";
  return false;
}

const OFFICER_COPY: Record<string, { title: string; lede: string; empty: string }> = {
  DISTRICT_OFFICER: {
    title: "District review",
    lede: "Approve, reject, or return batches in your district. A second district officer must approve too — sign that person in on the real form as district1.officer2@skillpass.local. You can also delegate your seat.",
    empty: "No batch is in district review. A training centre has to submit one before you can decide.",
  },
  QUALITY_REVIEWER: {
    title: "Quality review",
    lede: "Batches of 50 or more candidates stop here after district quorum. Approve, reject, or return them, and publish a course rule version when the pass marks change.",
    empty: "No batch is in quality review. Smaller batches skip this step and go to the state officer.",
  },
  STATE_OFFICER: {
    title: "State review",
    lede: "Give the final approval. You can also cancel a certificate or decide a name correction.",
    empty: "No batch is waiting for a state decision. After two district approvals, batches under 50 candidates arrive here.",
  },
};

function decisionMessage(status: string): string {
  if (status === "DISTRICT_REVIEW") {
    return "Approve recorded. A second district officer must approve before this batch moves on.";
  }
  if (status === "STATE_REVIEW") {
    return "District quorum reached. Sign in as State Officer and approve to finish this batch.";
  }
  if (status === "APPROVED") {
    return "Batch approved. Certificate numbers appear below as issuance finishes.";
  }
  if (status === "QUALITY_REVIEW") {
    return "Sent to quality review. Batches of 50 or more candidates stop here before state.";
  }
  return `Decision recorded. Batch is now ${status}.`;
}

export function OfficerPage() {
  const { token, user } = useAuth();
  const role = user?.role;
  const isOfficer = role ? OFFICER_ROLES.has(role) : false;
  const canDelegate = role === "DISTRICT_OFFICER";
  const canEditRules = role === "QUALITY_REVIEWER";
  const canCancel = role === "STATE_OFFICER";
  const canDecideCorrection = role === "STATE_OFFICER";

  const [batchId, setBatchId] = useState("");
  const [reason, setReason] = useState("");
  const [added, setAdded] = useState<QueueItem[]>([]);
  const [serverItems, setServerItems] = useState<QueueItem[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refreshQueue = useCallback(async () => {
    if (!token || !isOfficer) return;
    try {
      const rows = await listBatches(token);
      setServerItems(
        rows.map((row) => ({
          id: row.id,
          status: row.status,
          candidateCount: row.candidateCount,
        })),
      );
    } catch (error) {
      setErr(failureText(error, "Could not load the queue"));
    }
  }, [token, isOfficer]);

  useEffect(() => {
    void refreshQueue();
    const timer = window.setInterval(() => void refreshQueue(), 4000);
    return () => window.clearInterval(timer);
  }, [refreshQueue]);

  const queue = useMemo(() => {
    return buildQueue([...serverItems, ...added], []);
  }, [serverItems, added]);
  const approvedIds = queue
    .filter((item) => item.status === "APPROVED")
    .map((item) => item.id);

  function addToQueue() {
    const id = batchId.trim();
    if (!id) return;
    setAdded((current) =>
      current.some((item) => item.id === id)
        ? current
        : [...current, { id, status: "ADDED", candidateCount: null }],
    );
  }

  async function onDecide(id: string, decision: "approve" | "reject" | "return") {
    if (!token) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const result = await decideBatch(token, id, decision, reason.trim() || undefined);
      const updated = readDecisionBatch(result);
      if (updated) {
        const tracked = readTrackedBatch();
        if (tracked?.id === updated.id) {
          writeTrackedBatch({
            ...tracked,
            status: updated.status,
            candidateCount: updated.candidateCount,
          });
        }
        setServerItems((current) => {
          const next = {
            id: updated.id,
            status: updated.status,
            candidateCount: updated.candidateCount,
          };
          const index = current.findIndex((item) => item.id === updated.id);
          if (index < 0) return [next, ...current];
          const copy = current.slice();
          copy[index] = next;
          return copy;
        });
      }
      setMsg(updated ? decisionMessage(updated.status) : `${decision} recorded for this batch.`);
      await refreshQueue();
    } catch (error) {
      setErr(failureText(error, "Decision failed"));
    } finally {
      setBusy(false);
    }
  }

  const copy = OFFICER_COPY[role ?? ""] ?? {
    title: "Review",
    lede: "This workspace is for district, quality, and state officers.",
    empty: "Nothing is waiting.",
  };

  if (!isOfficer) {
    return (
      <PageShell title={copy.title} lede={copy.lede}>
        <Message>Sign in as a district, quality, or state officer to review batches.</Message>
      </PageShell>
    );
  }

  return (
    <PageShell title={copy.title} lede={copy.lede}>
      {msg ? <Message tone="ok">{msg}</Message> : null}
      {err ? <Message tone="error">{err}</Message> : null}
      <QueueSection
        queue={queue}
        role={role ?? ""}
        reason={reason}
        batchId={batchId}
        busy={busy}
        onReason={setReason}
        onBatchId={setBatchId}
        onAdd={addToQueue}
        onDecide={(id, decision) => void onDecide(id, decision)}
        emptyMessage={copy.empty}
      />
      {token && role === "STATE_OFFICER" && approvedIds.length > 0 ? (
        <IssuedCertificates token={token} batchIds={approvedIds} />
      ) : null}
      {canDelegate ? (
        <DelegationSection token={token} busy={busy} setBusy={setBusy} setMsg={setMsg} setErr={setErr} />
      ) : null}
      {canEditRules ? (
        <RulesSection token={token} busy={busy} setBusy={setBusy} setMsg={setMsg} setErr={setErr} />
      ) : null}
      {canCancel ? (
        <CancelSection token={token} busy={busy} setBusy={setBusy} setMsg={setMsg} setErr={setErr} />
      ) : null}
      {canDecideCorrection ? (
        <CorrectionSection token={token} busy={busy} setBusy={setBusy} setMsg={setMsg} setErr={setErr} />
      ) : null}
    </PageShell>
  );
}

function QueueSection({
  queue,
  role,
  reason,
  batchId,
  busy,
  onReason,
  onBatchId,
  onAdd,
  onDecide,
  emptyMessage,
}: {
  queue: QueueItem[];
  role: string;
  reason: string;
  batchId: string;
  busy: boolean;
  onReason: (value: string) => void;
  onBatchId: (value: string) => void;
  onAdd: () => void;
  onDecide: (id: string, decision: "approve" | "reject" | "return") => void;
  emptyMessage: string;
}) {
  return (
    <Section
      title="Pending queue"
      hint="Approve, reject, or return. The reason below is sent with the next decision."
      emphasis
    >
      <p className="text-sm text-note">{queue.length} in view · loaded from workflow</p>
      <Field label="Decision reason" hint="Optional. Used by Approve, Reject, and Return.">
        <input className={inputClass} value={reason} onChange={(event) => onReason(event.target.value)} />
      </Field>
      {queue.length === 0 ? (
        <p className="text-sm text-note">
          {emptyMessage}
        </p>
      ) : (
        <ul className="space-y-3">
          {queue.map((item) => (
            <QueueRow
              key={item.id}
              item={item}
              busy={busy}
              canAct={canActOn(role, item.status)}
              onDecide={onDecide}
            />
          ))}
        </ul>
      )}
      <Field label="Batch id" hint="Add a batch that is not already in this list.">
        <input
          className={`${inputClass} font-mono`}
          value={batchId}
          onChange={(event) => onBatchId(event.target.value)}
          placeholder="Batch UUID"
        />
      </Field>
      <button type="button" className={btnSecondaryClass} disabled={busy || !batchId.trim()} onClick={onAdd}>
        Add to queue
      </button>
    </Section>
  );
}

function QueueRow({
  item,
  busy,
  canAct,
  onDecide,
}: {
  item: QueueItem;
  busy: boolean;
  canAct: boolean;
  onDecide: (id: string, decision: "approve" | "reject" | "return") => void;
}) {
  const count = item.candidateCount === null ? "—" : String(item.candidateCount);
  return (
    <li className="border border-rule bg-paper px-3 py-3">
      <p className="break-all font-mono text-xs">{item.id}</p>
      <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
        <StatusPill>{item.status}</StatusPill>
        <span>{count} candidates</span>
      </p>
      {canAct ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btnClass} disabled={busy} onClick={() => onDecide(item.id, "approve")}>
            Approve
          </button>
          <button type="button" className={btnDangerClass} disabled={busy} onClick={() => onDecide(item.id, "reject")}>
            Reject
          </button>
          <button type="button" className={btnSecondaryClass} disabled={busy} onClick={() => onDecide(item.id, "return")}>
            Return
          </button>
        </div>
      ) : (
        <p className="mt-3 text-sm text-note">No action for this role at {item.status}.</p>
      )}
    </li>
  );
}

type SectionApi = {
  token: string | null;
  busy: boolean;
  setBusy: (value: boolean) => void;
  setMsg: (value: string | null) => void;
  setErr: (value: string | null) => void;
};

function DelegationSection(props: SectionApi) {
  const [delegateId, setDelegateId] = useState("");
  const [districtId, setDistrictId] = useState("district-1");
  const [startsAt, setStartsAt] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const ready = delegateId.trim() && districtId.trim() && startsAt && expiresAt;

  async function onDelegate() {
    if (!props.token) return;
    props.setBusy(true);
    props.setErr(null);
    props.setMsg(null);
    try {
      await createDelegation(props.token, {
        delegateId: delegateId.trim(),
        districtId: districtId.trim(),
        startsAt: new Date(startsAt).toISOString(),
        expiresAt: new Date(expiresAt).toISOString(),
      });
      props.setMsg("Delegation created. That officer can act for you until it expires.");
    } catch (error) {
      props.setErr(failureText(error, "Delegation failed"));
    } finally {
      props.setBusy(false);
    }
  }

  return (
    <Section
      title="Delegation"
      hint="Let another officer act in a district between two times. Delegate user ID is the account id on the role bar."
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Delegate user ID" hint="UUID from their role bar (account id).">
          <input className={`${inputClass} font-mono`} value={delegateId} onChange={(event) => setDelegateId(event.target.value)} />
        </Field>
        <Field label="District ID" hint="Seeded district is district-1.">
          <input className={inputClass} value={districtId} onChange={(event) => setDistrictId(event.target.value)} />
        </Field>
        <Field label="Starts at">
          <input type="datetime-local" className={inputClass} value={startsAt} onChange={(event) => setStartsAt(event.target.value)} />
        </Field>
        <Field label="Expires at">
          <input type="datetime-local" className={inputClass} value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} />
        </Field>
      </div>
      <button type="button" className={btnSecondaryClass} disabled={props.busy || !ready} onClick={() => void onDelegate()}>
        Create delegation
      </button>
    </Section>
  );
}

function RulesSection(props: SectionApi) {
  const [courseId, setCourseId] = useState("");
  const [minAttendancePct, setMinAttendancePct] = useState(75);
  const [minMarksPct, setMinMarksPct] = useState(40);
  const [requiresPractical, setRequiresPractical] = useState(true);
  const [minPracticalMarks, setMinPracticalMarks] = useState(40);

  async function onRules() {
    if (!props.token) return;
    props.setBusy(true);
    props.setErr(null);
    props.setMsg(null);
    try {
      await createCourseRules(props.token, courseId.trim(), {
        minAttendancePct,
        minMarksPct,
        requiresPractical,
        minPracticalMarks,
      });
      props.setMsg("Course rule version published. New batches use this version.");
    } catch (error) {
      props.setErr(failureText(error, "Rules update failed"));
    } finally {
      props.setBusy(false);
    }
  }

  return (
    <Section title="Course rule version" hint="Publishes the pass marks for one course. Existing batches keep their current version.">
      <Field label="Course ID" hint="Same UUID used when the centre created the batch.">
        <input className={`${inputClass} font-mono`} value={courseId} onChange={(event) => setCourseId(event.target.value)} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Min attendance %">
          <input type="number" className={inputClass} value={minAttendancePct} onChange={(event) => setMinAttendancePct(Number(event.target.value))} />
        </Field>
        <Field label="Min marks %">
          <input type="number" className={inputClass} value={minMarksPct} onChange={(event) => setMinMarksPct(Number(event.target.value))} />
        </Field>
        <Field label="Min practical marks">
          <input type="number" className={inputClass} value={minPracticalMarks} onChange={(event) => setMinPracticalMarks(Number(event.target.value))} />
        </Field>
        <label className="flex items-center gap-2 self-end text-sm">
          <input type="checkbox" checked={requiresPractical} onChange={(event) => setRequiresPractical(event.target.checked)} />
          Requires practical
        </label>
      </div>
      <button type="button" className={btnSecondaryClass} disabled={props.busy || !courseId.trim()} onClick={() => void onRules()}>
        Publish rule version
      </button>
    </Section>
  );
}

function CancelSection(props: SectionApi) {
  const [certNo, setCertNo] = useState("");
  const [cancelReason, setCancelReason] = useState("");

  async function onCancel() {
    if (!props.token) return;
    props.setBusy(true);
    props.setErr(null);
    props.setMsg(null);
    try {
      await cancelCertificate(props.token, certNo.trim(), cancelReason.trim());
      props.setMsg(`Cancel requested for ${certNo.trim()}. Public verify will show the new status after it is applied.`);
    } catch (error) {
      props.setErr(failureText(error, "Cancel failed"));
    } finally {
      props.setBusy(false);
    }
  }

  return (
    <Section title="Cancel certificate" hint="State only. A cancel request does not delete the number; verification shows it as cancelled.">
      <Field label="Certificate number">
        <input className={`${inputClass} font-mono`} value={certNo} onChange={(event) => setCertNo(event.target.value)} />
      </Field>
      <Field label="Reason" hint="Required. Stored with the cancel request.">
        <input className={inputClass} value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} />
      </Field>
      <button type="button" className={btnDangerClass} disabled={props.busy || !certNo.trim() || !cancelReason.trim()} onClick={() => void onCancel()}>
        Request cancel
      </button>
    </Section>
  );
}

function CorrectionSection(props: SectionApi) {
  const [correctionId, setCorrectionId] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");

  async function onCorrectionDecide(decision: "approve" | "reject") {
    if (!props.token) return;
    props.setBusy(true);
    props.setErr(null);
    props.setMsg(null);
    try {
      await decideCorrection(props.token, correctionId.trim(), decision, correctionReason.trim() || undefined);
      props.setMsg(
        decision === "approve"
          ? "Correction approved. A replacement certificate is issued when issuance finishes."
          : "Correction rejected. The certificate name stays as issued.",
      );
    } catch (error) {
      props.setErr(failureText(error, "Correction decision failed"));
    } finally {
      props.setBusy(false);
    }
  }

  return (
    <Section title="Name correction decision" hint="State only. The correction id comes back when a candidate submits a name change.">
      <Field label="Correction ID">
        <input className={`${inputClass} font-mono`} value={correctionId} onChange={(event) => setCorrectionId(event.target.value)} />
      </Field>
      <Field label="Decision reason" hint="Optional note stored with the decision.">
        <input className={inputClass} value={correctionReason} onChange={(event) => setCorrectionReason(event.target.value)} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnSecondaryClass} disabled={props.busy || !correctionId.trim()} onClick={() => void onCorrectionDecide("approve")}>
          Approve correction
        </button>
        <button type="button" className={btnDangerClass} disabled={props.busy || !correctionId.trim()} onClick={() => void onCorrectionDecide("reject")}>
          Reject correction
        </button>
      </div>
    </Section>
  );
}
