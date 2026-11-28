import {
  Award,
  Download,
  FileEdit,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  ApiError,
  downloadCertificate,
  formatHttpError,
  listMyCertificates,
  submitCorrection,
} from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { IssuedCertificates } from "../components/IssuedCertificates";
import { readTrackedBatch } from "../demo/batchMemory";
import {
  AlertBanner,
  btnPrimaryClass,
  btnSecondaryClass,
  Card,
  Field,
  inputClass,
  StatusBadge,
} from "../components/ui";

function explainCandidateError(error: unknown, action: "download" | "correction"): string {
  if (error instanceof ApiError && error.status === 403) {
    return action === "download"
      ? "HTTP 403: This candidate account does not own that certificate."
      : "HTTP 403: Only the certificate holder can request a name correction.";
  }
  if (error instanceof ApiError && error.status === 404) {
    return "HTTP 404: No certificate found with that number.";
  }
  return formatHttpError(error, "Request failed");
}

export function CandidatePage() {
  const { token, user } = useAuth();
  const [certs, setCerts] = useState<unknown[]>([]);
  const [listNote, setListNote] = useState<string | null>(null);
  const [manualCertNo, setManualCertNo] = useState("");
  const [banner, setBanner] = useState<{
    tone: "success" | "error" | "info";
    message: string;
  } | null>(null);
  const [busy, setBusy] = useState<"download" | "correction" | null>(null);

  // Name correction drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [corrCertNo, setCorrCertNo] = useState("");
  const [correctedName, setCorrectedName] = useState("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (!token || user?.role !== "CANDIDATE") return;
    let cancelled = false;
    void (async () => {
      const result = await listMyCertificates(token);
      if (cancelled) return;
      setCerts(result.items);
      setListNote(result.message ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [token, user?.role]);

  async function onDownload(number: string) {
    if (!token || !number.trim()) return;
    setBusy("download");
    setBanner(null);
    try {
      const result = await downloadCertificate(token, number.trim());
      if (!result.ok) {
        setBanner({ tone: "error", message: result.message });
        return;
      }
      if (result.url) window.open(result.url, "_blank", "noopener,noreferrer");
      setBanner({
        tone: "success",
        message: result.url
          ? "Signed PDF URL generated and opened in a new tab."
          : `Download ready: ${result.message}`,
      });
    } catch (error) {
      setBanner({ tone: "error", message: explainCandidateError(error, "download") });
    } finally {
      setBusy(null);
    }
  }

  function openCorrectionDrawer(certNo: string) {
    setCorrCertNo(certNo);
    setDrawerOpen(true);
  }

  async function onCorrection() {
    if (!token) return;
    setBusy("correction");
    setBanner(null);
    try {
      await submitCorrection(token, {
        certNo: corrCertNo.trim(),
        correctedName: correctedName.trim(),
        reason: reason.trim(),
      });
      setDrawerOpen(false);
      setCorrectedName("");
      setReason("");
      setBanner({
        tone: "success",
        message:
          "Name correction submitted. A State Officer must approve it before a replacement certificate is issued.",
      });
    } catch (error) {
      setBanner({ tone: "error", message: explainCandidateError(error, "correction") });
    } finally {
      setBusy(null);
    }
  }

  const tracked = readTrackedBatch();

  if (!user || user.role !== "CANDIDATE") {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">
          Candidate Portal
        </h1>
        <AlertBanner
          tone="info"
          message="Sign in as a candidate to download certificates and request a name correction."
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Your certificates
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Download the PDF for a certificate number, or ask for a name correction.
          </p>
        </div>
        <button
          type="button"
          onClick={() => openCorrectionDrawer(manualCertNo)}
          className={btnSecondaryClass}
        >
          <FileEdit className="h-4 w-4" />
          Request Name Correction
        </button>
      </div>

      {token && tracked?.status === "APPROVED" ? (
        <IssuedCertificates token={token} batchIds={[tracked.id]} />
      ) : null}

      {banner ? (
        <AlertBanner
          tone={banner.tone}
          message={banner.message}
          onDismiss={() => setBanner(null)}
        />
      ) : null}

      {/* Direct Lookup Card */}
      <Card
        title="Quick Certificate Access"
        subtitle="Enter your certificate number to download the signed PDF or start a correction."
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Field label="Certificate Number">
              <input
                className={`${inputClass} font-mono text-xs`}
                value={manualCertNo}
                onChange={(e) => setManualCertNo(e.target.value)}
                placeholder="CERT-…"
              />
            </Field>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy !== null || !manualCertNo.trim()}
              onClick={() => void onDownload(manualCertNo)}
              className={btnPrimaryClass}
            >
              <Download className="h-4 w-4" />
              {busy === "download" ? "Preparing…" : "Download PDF"}
            </button>
            <button
              type="button"
              disabled={!manualCertNo.trim()}
              onClick={() => openCorrectionDrawer(manualCertNo)}
              className={btnSecondaryClass}
            >
              <FileEdit className="h-4 w-4" />
              Correct Name
            </button>
          </div>
        </div>
      </Card>

      {/* Issued Certificate Cards */}
      <Card title="Issued Certificates" subtitle={listNote ?? "Your verified SkillPass credentials."}>
        {certs.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
            No certificates returned by list endpoint. Use Quick Certificate Access above with your certificate number.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {certs.map((cert, index) => {
              const row = cert as Record<string, unknown>;
              const number = String(
                row.certificateNumber ?? row.certNo ?? row.id ?? index,
              );
              const status = String(row.status ?? "VALID");
              const course = row.courseName ? String(row.courseName) : "SkillPass Credential";
              return (
                <div
                  key={number}
                  className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Award className="h-4 w-4 text-seal" />
                        <span className="text-sm font-semibold text-slate-900">
                          {course}
                        </span>
                      </div>
                      <StatusBadge status={status} />
                    </div>
                    <p className="break-all font-mono text-xs text-slate-600">
                      {number}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void onDownload(number)}
                      className={btnPrimaryClass}
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => openCorrectionDrawer(number)}
                      className={btnSecondaryClass}
                    >
                      <FileEdit className="h-3.5 w-3.5" />
                      Name Correction
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Name Correction Request Drawer */}
      {drawerOpen ? (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/30 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Name Correction Request"
        >
          <div className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Request Name Correction
                </h2>
                <p className="text-xs text-slate-500">
                  Reviewed by State Officer before re-issuance.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close drawer"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <Field label="Certificate Number">
                <input
                  className={`${inputClass} font-mono text-xs`}
                  value={corrCertNo}
                  onChange={(e) => setCorrCertNo(e.target.value)}
                  placeholder="CERT-…"
                />
              </Field>
              <Field
                label="Corrected Name"
                hint="Exact spelling to appear on the replacement certificate."
              >
                <input
                  className={inputClass}
                  value={correctedName}
                  onChange={(e) => setCorrectedName(e.target.value)}
                  placeholder="e.g. Asha Rao"
                />
              </Field>
              <Field label="Reason" hint="Why the printed name needs correction.">
                <textarea
                  rows={3}
                  className="w-full rounded-sm border border-rule bg-field p-3 text-sm text-ink"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Typo in surname during centre upload"
                />
              </Field>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-4">
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className={btnSecondaryClass}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  busy !== null ||
                  !corrCertNo.trim() ||
                  !correctedName.trim() ||
                  !reason.trim()
                }
                onClick={() => void onCorrection()}
                className={btnPrimaryClass}
              >
                {busy === "correction" ? "Submitting…" : "Submit Correction"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
