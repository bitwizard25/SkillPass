import {
  Check,
  Download,
  FileSpreadsheet,
  Plus,
  Send,
  UploadCloud,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import {
  ApiError,
  createBatch,
  eventsStreamUrl,
  formatHttpError,
  listBatches,
  listCourses,
  submitBatch,
  uploadCandidates,
} from "../api/client";
import type { Batch, CourseSummary, UploadRowError } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { SseTerminal, eventTypeOf } from "../components/SseTerminal";
import {
  AlertBanner,
  btnPrimaryClass,
  btnSecondaryClass,
  Card,
  Field,
  inputClass,
  StatusBadge,
} from "../components/ui";
import { IssuedCertificates } from "../components/IssuedCertificates";
import { UploadErrors } from "../components/UploadErrors";
import { readTrackedBatch, writeTrackedBatch } from "../demo/batchMemory";
import { useEventSource } from "../hooks/useEventSource";

const SAMPLE_CSV = `name,phone,attendance_pct,marks_pct,practical_marks
Asha Rao,9000000001,90,80,70
Ravi Menon,9000000002,88,76,65
Priya Nair,9000000003,92,84,78
Karan Patel,9000000004,81,72,68
Meera Iyer,9000000005,95,89,85
`;

const BAD_CSV = `name,phone,attendance_pct,marks_pct,practical_marks
Asha Rao,9000000001,90,80,70
Bad Row,12345,110,80,
`;

const PIPELINE_STAGES = [
  "DRAFT",
  "DISTRICT",
  "QUALITY",
  "STATE",
  "APPROVED",
] as const;

function stageIndex(status: string): number {
  const s = status.toUpperCase();
  if (s === "DRAFT" || s === "RETURNED") return 0;
  if (s.includes("DISTRICT") || s === "SUBMITTED") return 1;
  if (s.includes("QUALITY")) return 2;
  if (s.includes("STATE") || s === "ESCALATED") return 3;
  if (s === "APPROVED" || s === "ISSUED") return 4;
  return 0;
}

function downloadCsv(contents: string, filename: string) {
  const blob = new Blob([contents], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function TrainingCentrePage() {
  const { token, user } = useAuth();
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [courseId, setCourseId] = useState("");
  const [batches, setBatches] = useState<Batch[]>(() => {
    const t = readTrackedBatch();
    return t
      ? [
          {
            id: t.id,
            courseId: t.courseId,
            centreId: "",
            districtId: "",
            status: t.status,
            candidateCount: t.candidateCount,
            version: 1,
          },
        ]
      : [];
  });
  const [activeBatchId, setActiveBatchId] = useState<string>(
    () => readTrackedBatch()?.id ?? "",
  );
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [rowErrors, setRowErrors] = useState<UploadRowError[] | null>(null);
  const [banner, setBanner] = useState<{
    tone: "success" | "error" | "info";
    message: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [corrFilter, setCorrFilter] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const streamUrl = useMemo(
    () => (token ? eventsStreamUrl(token) : null),
    [token],
  );
  const { events, connected, error: sseError, clear } = useEventSource(
    streamUrl,
    Boolean(token && user?.role === "TRAINING_CENTRE"),
  );

  const activeBatch =
    batches.find((b) => b.id === activeBatchId) ?? batches[0] ?? null;
  const selectedCourse = courses.find((course) => course.id === courseId) ?? null;
  const approvedIds = batches
    .filter((batch) => batch.status === "APPROVED")
    .map((batch) => batch.id);

  useEffect(() => {
    if (!token || user?.role !== "TRAINING_CENTRE") return;
    let cancelled = false;
    void (async () => {
      try {
        const [courseRows, batchRows] = await Promise.all([
          listCourses(token),
          listBatches(token),
        ]);
        if (cancelled) return;
        setCourses(courseRows);
        setCourseId((current) => current || courseRows[0]?.id || "");
        if (batchRows.length > 0) {
          setBatches(batchRows);
          const latest = batchRows[0];
          if (latest) {
            setActiveBatchId(latest.id);
            writeTrackedBatch({
              id: latest.id,
              status: latest.status,
              candidateCount: latest.candidateCount,
              courseId: latest.courseId,
            });
          }
        }
      } catch (err) {
        if (!cancelled) {
          setBanner({
            tone: "error",
            message: formatHttpError(err, "Could not load courses"),
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, user?.role]);

  function upsertBatch(next: Batch) {
    setBatches((prev) => {
      const idx = prev.findIndex((b) => b.id === next.id);
      if (idx === -1) return [next, ...prev];
      const copy = prev.slice();
      copy[idx] = next;
      return copy;
    });
    setActiveBatchId(next.id);
    writeTrackedBatch({
      id: next.id,
      status: next.status,
      candidateCount: next.candidateCount,
      courseId: next.courseId,
    });
  }

  async function onCreate() {
    if (!token || !courseId.trim()) return;
    setBusy(true);
    setBanner(null);
    setRowErrors(null);
    try {
      const created = await createBatch(token, courseId.trim());
      upsertBatch(created);
      setBanner({
        tone: "success",
        message: `Draft batch ${created.id.slice(0, 8)}… created. Drag & drop your candidate CSV below.`,
      });
    } catch (err) {
      setBanner({ tone: "error", message: formatHttpError(err, "Create batch failed") });
    } finally {
      setBusy(false);
    }
  }

  async function onUpload() {
    if (!token || !activeBatch || !file) return;
    setBusy(true);
    setBanner(null);
    setRowErrors(null);
    try {
      const res = await uploadCandidates(token, activeBatch.id, file);
      upsertBatch(res.batch);
      setBanner({
        tone: "success",
        message: `Uploaded ${res.candidateCount} candidates. Rule version pinned. Submit when the sheet looks right.`,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 422 && err.uploadErrors) {
        setRowErrors(err.uploadErrors);
        setBanner({
          tone: "error",
          message: `CSV validation failed (HTTP 422) with ${err.uploadErrors.length} row error(s).`,
        });
      } else {
        setBanner({ tone: "error", message: formatHttpError(err, "Upload failed") });
      }
    } finally {
      setBusy(false);
    }
  }

  async function onSubmit(batchId: string) {
    if (!token) return;
    setBusy(true);
    setBanner(null);
    try {
      const updated = await submitBatch(token, batchId);
      upsertBatch(updated);
      setBanner({
        tone: "success",
        message: `Batch submitted to District Review (${updated.status}).`,
      });
    } catch (err) {
      setBanner({ tone: "error", message: formatHttpError(err, "Submit failed") });
    } finally {
      setBusy(false);
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      setFile(dropped);
      setRowErrors(null);
    }
  }

  const batchEvents = events.filter((e) =>
    eventTypeOf(e).toLowerCase().includes("batch"),
  );

  if (!user || user.role !== "TRAINING_CENTRE") {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">
          Training Centre
        </h1>
        <AlertBanner
          tone="info"
          message="Sign in as a training centre to create batches and upload candidate CSVs."
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Training Centre
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Create a draft batch, choose a course, upload the candidate CSV, and submit it for district review.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => downloadCsv(SAMPLE_CSV, "skillpass-candidates.csv")}
            className={btnSecondaryClass}
          >
            <Download className="h-4 w-4" />
            Sample CSV
          </button>
          <button
            type="button"
            onClick={() => downloadCsv(BAD_CSV, "skillpass-candidates-invalid.csv")}
            className={btnSecondaryClass}
          >
            <Download className="h-4 w-4" />
            Invalid sample
          </button>
        </div>
      </div>

      {banner ? (
        <AlertBanner
          tone={banner.tone}
          message={banner.message}
          onDismiss={() => setBanner(null)}
        />
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Create + CSV Upload */}
        <div className="space-y-5 lg:col-span-7">
          <Card
            title="1. Create Draft Batch"
            subtitle="Pick a seeded course. The batch pins that course’s current pass rules."
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1">
                <Field
                  label="Course"
                  hint={
                    selectedCourse?.rules
                      ? `Pass rules: attendance ≥ ${selectedCourse.rules.minAttendancePct}%, marks ≥ ${selectedCourse.rules.minMarksPct}%, practical ≥ ${selectedCourse.rules.minPracticalMarks}.`
                      : "Courses load from workflow."
                  }
                >
                  <select
                    className={inputClass}
                    value={courseId}
                    onChange={(e) => setCourseId(e.target.value)}
                  >
                    <option value="">Select a course</option>
                    {courses.map((course) => (
                      <option key={course.id} value={course.id}>
                        {course.code} — {course.name}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <button
                type="button"
                disabled={busy || !courseId.trim()}
                onClick={() => void onCreate()}
                className={btnPrimaryClass}
              >
                <Plus className="h-4 w-4" />
                Create Draft
              </button>
            </div>
          </Card>

          <Card
            title="2. Upload Candidate CSV"
            subtitle={
              activeBatch
                ? `Target batch: ${activeBatch.id.slice(0, 8)}… (${activeBatch.status})`
                : "Create a draft batch first to unlock CSV upload."
            }
          >
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors ${
                dragOver
                  ? "border-seal bg-manila/70"
                  : "border-slate-200 bg-slate-50/60 hover:border-slate-300 hover:bg-slate-50"
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setRowErrors(null);
                }}
              />
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-manila text-seal">
                <UploadCloud className="h-5 w-5" />
              </div>
              <p className="mt-3 text-sm font-medium text-slate-900">
                {file ? file.name : "Drop candidate CSV here, or click to browse"}
              </p>
              <p className="mt-1 font-mono text-[11px] text-slate-500">
                Columns: name, phone, attendance_pct, marks_pct, practical_marks
              </p>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <FileSpreadsheet className="h-4 w-4 text-slate-400" />
                <span>{file ? `${(file.size / 1024).toFixed(1)} KB` : "No file selected"}</span>
                <button
                  type="button"
                  onClick={() => downloadCsv(SAMPLE_CSV, "skillpass-demo-candidates.csv")}
                  className="ml-1 font-medium text-indigo-600 underline underline-offset-2 hover:text-indigo-700"
                >
                  Download demo CSV
                </button>
              </div>
              <button
                type="button"
                disabled={
                  busy ||
                  !file ||
                  !activeBatch ||
                  activeBatch.status !== "DRAFT"
                }
                onClick={() => void onUpload()}
                className={btnPrimaryClass}
              >
                <UploadCloud className="h-4 w-4" />
                {busy ? "Uploading…" : "Upload CSV"}
              </button>
            </div>
          </Card>

          {rowErrors ? <UploadErrors rows={rowErrors} /> : null}
        </div>

        {/* Right: SSE mini-feed */}
        <div className="lg:col-span-5">
          <SseTerminal
            events={batchEvents}
            connected={connected}
            sseError={sseError}
            correlationFilter={corrFilter}
            onCorrelationFilter={setCorrFilter}
            onClear={clear}
            emptyMessage="Batch lifecycle events (batch.created, batch.submitted) will stream here."
          />
        </div>
      </div>

      {/* Live Batch Tracker Table */}
      <Card
        title="Live Batch Tracker"
        subtitle="Track stage progression from DRAFT through DISTRICT, QUALITY, STATE, and APPROVED."
      >
        {batches.length === 0 ? (
          <p className="text-sm text-slate-500">
            No batches in this session yet. Create a draft batch above to begin.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 pr-4 font-semibold">Batch ID</th>
                  <th className="py-2.5 pr-4 font-semibold">Candidates</th>
                  <th className="py-2.5 pr-4 font-semibold">Status</th>
                  <th className="py-2.5 pr-4 font-semibold">Stage Stepper</th>
                  <th className="py-2.5 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {batches.map((b) => {
                  const idx = stageIndex(b.status);
                  const canSubmit = b.status === "DRAFT" && b.candidateCount > 0;
                  return (
                    <tr
                      key={b.id}
                      onClick={() => setActiveBatchId(b.id)}
                      className={`cursor-pointer transition-colors hover:bg-slate-50 ${
                        b.id === activeBatch?.id ? "bg-manila/50" : ""
                      }`}
                    >
                      <td className="py-3 pr-4 font-mono text-slate-800">
                        {b.id}
                      </td>
                      <td className="py-3 pr-4 font-mono text-slate-700">
                        {b.candidateCount}
                      </td>
                      <td className="py-3 pr-4">
                        <StatusBadge status={b.status} />
                      </td>
                      <td className="py-3 pr-4">
                        <div className="flex items-center gap-1">
                          {PIPELINE_STAGES.map((stage, sIdx) => {
                            const done = sIdx < idx;
                            const current = sIdx === idx;
                            return (
                              <div key={stage} className="flex items-center gap-1">
                                <span
                                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                                    done
                                      ? "bg-emerald-50 text-emerald-700"
                                      : current
                                        ? "bg-seal text-field"
                                        : "bg-slate-100 text-slate-400"
                                  }`}
                                >
                                  {done ? <Check className="h-2.5 w-2.5" /> : null}
                                  {stage}
                                </span>
                                {sIdx < PIPELINE_STAGES.length - 1 ? (
                                  <span className="text-slate-300">→</span>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      </td>
                      <td className="py-3 text-right">
                        {b.status === "DRAFT" ? (
                          <button
                            type="button"
                            disabled={busy || !canSubmit}
                            onClick={(e) => {
                              e.stopPropagation();
                              void onSubmit(b.id);
                            }}
                            className={btnPrimaryClass}
                          >
                            <Send className="h-3.5 w-3.5" />
                            Submit
                          </button>
                        ) : (
                          <span className="font-mono text-[11px] text-slate-400">
                            In Review
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {token && approvedIds.length > 0 ? (
        <IssuedCertificates token={token} batchIds={approvedIds} />
      ) : null}
    </div>
  );
}
