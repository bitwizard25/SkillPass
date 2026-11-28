import {
  ArrowRight,
  BadgeCheck,
  ChevronDown,
  ChevronUp,
  Layers,
  Search,
  ShieldAlert,
  ShieldCheck,
  Timer,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ApiError,
  bulkVerifyCertificates,
  formatHttpError,
  verifyCertificate,
} from "../api/client";
import type { BulkVerifyResponse, VerifyResult } from "../api/types";
import {
  AlertBanner,
  btnPrimaryClass,
  btnSecondaryClass,
  Card,
  Field,
  inputClass,
  StatusBadge,
} from "../components/ui";

function issuedLabel(value: string | null): string {
  if (!value) return "Not recorded";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString();
}

export function VerifyPage() {
  const { certNo: routeCertNo } = useParams();
  const navigate = useNavigate();
  const [input, setInput] = useState(routeCertNo ?? "");
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loading, setLoading] = useState(false);

  // Partner Bulk Verify collapsible state
  const [bulkOpen, setBulkOpen] = useState(false);
  const [apiKey, setApiKey] = useState("partner-alpha-key");
  const [bulkInput, setBulkInput] = useState(
    "SP-DEMO-0001, SP-DEMO-0002",
  );
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkResult, setBulkResult] = useState<BulkVerifyResponse | null>(null);
  const [bulkRateLimited, setBulkRateLimited] = useState<{
    retryAfter?: number | undefined;
    message: string;
  } | null>(null);
  const [bulkErr, setBulkErr] = useState<string | null>(null);

  useEffect(() => {
    if (!routeCertNo) {
      setResult(null);
      setError(null);
      setNotFound(false);
      return;
    }
    setInput(routeCertNo);
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError(null);
      setNotFound(false);
      try {
        const data = await verifyCertificate(routeCertNo);
        if (!cancelled) setResult(data);
      } catch (err) {
        if (cancelled) return;
        setResult(null);
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
          setError(null);
          return;
        }
        setError(formatHttpError(err, "Verification failed"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [routeCertNo]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const value = input.trim();
    if (!value) return;
    void navigate(`/verify/${encodeURIComponent(value)}`);
  }

  function fill1000Certs() {
    const base = routeCertNo ? [routeCertNo] : [];
    const generated = Array.from({ length: 1000 - base.length }, (_, i) => {
      return `SP-BULK-${String(i + 1).padStart(4, "0")}`;
    });
    setBulkInput([...base, ...generated].join(", "));
  }

  async function onBulkVerify() {
    const certs = bulkInput
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (certs.length === 0) return;

    setBulkBusy(true);
    setBulkErr(null);
    setBulkRateLimited(null);
    try {
      const res = await bulkVerifyCertificates(apiKey.trim(), certs);
      setBulkResult(res);
    } catch (err) {
      setBulkResult(null);
      if (err instanceof ApiError && err.status === 429) {
        setBulkRateLimited({
          retryAfter: err.body.retryAfter,
          message: err.message || "Partner rate limit exceeded",
        });
      } else {
        setBulkErr(formatHttpError(err, "Bulk verify failed"));
      }
    } finally {
      setBulkBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="text-center">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
          <BadgeCheck className="h-6 w-6" />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Public Certificate Verification
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Instant cryptographic &amp; registry lookup. No sign-in required.
        </p>
      </div>

      {/* Centered Search Trust Card */}
      <Card>
        <form onSubmit={onSubmit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Field label="Certificate Number">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  className={`${inputClass} pl-9 font-mono text-sm`}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="CERT-… or SP-…"
                  autoComplete="off"
                />
              </div>
            </Field>
          </div>
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className={btnPrimaryClass}
          >
            {loading ? "Checking…" : "Verify"}
          </button>
        </form>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
          <span>Quick test:</span>
          <button
            type="button"
            onClick={() => {
              setInput("CERT-UNSIGNED-0000");
              void navigate("/verify/CERT-UNSIGNED-0000");
            }}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] font-medium text-slate-700 hover:bg-slate-100"
          >
            CERT-UNSIGNED-0000 (Unsigned / 404)
          </button>
        </div>
      </Card>

      {error ? (
        <AlertBanner tone="error" message={error} onDismiss={() => setError(null)} />
      ) : null}

      {notFound && routeCertNo ? (
        <Card className="border-rose-200 bg-rose-50/40">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-rose-900">
                  Certificate Not Found
                </h2>
                <StatusBadge status="HTTP 404" tone="rose" />
              </div>
              <p className="mt-1 font-mono text-xs text-rose-700">
                {routeCertNo}
              </p>
              <p className="mt-1 text-xs text-rose-700/80">
                No matching record exists in the public verification register.
              </p>
            </div>
          </div>
        </Card>
      ) : null}

      {result ? <TrustResultCard result={result} /> : null}

      {/* Collapsible Partner Bulk Verify (1,000 certs) */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <button
          type="button"
          onClick={() => setBulkOpen((v) => !v)}
          className="flex w-full items-center justify-between px-5 py-3.5 text-left transition-colors hover:bg-slate-50"
        >
          <div className="flex items-center gap-2.5">
            <Layers className="h-4 w-4 text-seal" />
            <div>
              <p className="text-sm font-semibold text-slate-900">
                Partner Bulk Verify (up to 1,000 certs)
              </p>
              <p className="text-xs text-slate-500">
                Test high-throughput batch verification and 429 rate-limit enforcement.
              </p>
            </div>
          </div>
          {bulkOpen ? (
            <ChevronUp className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {bulkOpen ? (
          <div className="space-y-4 border-t border-slate-200 p-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Partner X-API-Key">
                <input
                  className={`${inputClass} font-mono text-xs`}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                />
              </Field>
              <div className="flex items-end justify-end gap-2">
                <button
                  type="button"
                  onClick={fill1000Certs}
                  className={btnSecondaryClass}
                >
                  Fill 1,000 Certs
                </button>
                <button
                  type="button"
                  disabled={bulkBusy || !bulkInput.trim()}
                  onClick={() => void onBulkVerify()}
                  className={btnPrimaryClass}
                >
                  {bulkBusy ? "Verifying…" : "Run Bulk Verify"}
                </button>
              </div>
            </div>

            <Field label="Certificate Numbers (comma or newline separated)">
              <textarea
                rows={3}
                value={bulkInput}
                onChange={(e) => setBulkInput(e.target.value)}
                className="w-full rounded-sm border border-rule bg-field p-3 font-mono text-xs text-ink"
              />
            </Field>

            {bulkErr ? (
              <AlertBanner
                tone="error"
                message={bulkErr}
                onDismiss={() => setBulkErr(null)}
              />
            ) : null}

            {bulkRateLimited ? (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
                <div className="flex items-center gap-2">
                  <StatusBadge status="HTTP 429 RATE LIMIT" tone="rose" />
                  <span>{bulkRateLimited.message}</span>
                </div>
                {bulkRateLimited.retryAfter !== undefined ? (
                  <span className="font-mono font-semibold">
                    Retry-After: {bulkRateLimited.retryAfter}s
                  </span>
                ) : null}
              </div>
            ) : null}

            {bulkResult ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <StatusBadge status="HTTP 200 OK" tone="emerald" />
                    <span className="text-xs font-medium text-slate-800">
                      {bulkResult.results.length} certificate(s) checked
                    </span>
                  </div>
                  <div className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 font-mono text-xs font-semibold text-emerald-700 shadow-xs">
                    <Timer className="h-3.5 w-3.5" />
                    {bulkResult.latencyMs} ms
                  </div>
                </div>
                <div className="mt-3 max-h-40 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 font-mono text-[11px]">
                  {bulkResult.results.slice(0, 25).map((item, idx) => (
                    <div
                      key={`${item.certificateNumber}-${idx}`}
                      className="flex items-center justify-between border-b border-slate-100 py-1 last:border-b-0"
                    >
                      <span className="text-slate-800">
                        {item.certificateNumber}
                      </span>
                      <StatusBadge
                        status={item.found ? item.status ?? "FOUND" : "NOT_FOUND"}
                        {...(item.found ? {} : { tone: "slate" as const })}
                      />
                    </div>
                  ))}
                  {bulkResult.results.length > 25 ? (
                    <p className="pt-1.5 text-center text-slate-400">
                      …and {bulkResult.results.length - 25} more
                    </p>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function TrustResultCard({ result }: { result: VerifyResult }) {
  const status = result.status.toUpperCase();
  const isValid = status === "VALID" || status === "ISSUED";
  const isCancelled = status === "CANCELLED";
  const isReplaced = status === "REPLACED";

  return (
    <Card className="overflow-hidden p-0">
      {/* Top Status Banner */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4 ${
          isValid
            ? "border-emerald-200 bg-emerald-50/70"
            : isCancelled
              ? "border-rose-200 bg-rose-50/70"
              : "border-amber-200 bg-amber-50/70"
        }`}
      >
        <div className="flex items-center gap-2.5">
          <ShieldCheck
            className={`h-6 w-6 ${
              isValid
                ? "text-emerald-600"
                : isCancelled
                  ? "text-rose-600"
                  : "text-amber-600"
            }`}
          />
          <div>
            <p className="text-xs font-medium text-slate-500">
              Registry Verification Status
            </p>
            <p className="font-mono text-xs font-semibold text-slate-900">
              {result.certificateNumber}
            </p>
          </div>
        </div>
        <StatusBadge
          status={status}
          className="px-3.5 py-1 text-xs font-semibold"
        />
      </div>

      {/* Metadata */}
      <dl className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
        <div>
          <dt className="text-xs font-medium text-slate-500">Candidate Name</dt>
          <dd className="mt-1 text-base font-semibold text-slate-900">
            {result.candidateName}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-slate-500">Course</dt>
          <dd className="mt-1 text-sm font-medium text-slate-800">
            {result.courseName}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-slate-500">Issued At</dt>
          <dd className="mt-1 text-xs text-slate-700">
            {issuedLabel(result.issuedAt)}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-slate-500">
            Replacement Certificate
          </dt>
          <dd className="mt-1">
            {result.replacedByNumber ? (
              <Link
                to={`/verify/${encodeURIComponent(result.replacedByNumber)}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 font-mono text-xs font-semibold text-amber-800 hover:bg-amber-100"
              >
                {result.replacedByNumber}
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            ) : (
              <span className="text-xs text-slate-400">
                {isReplaced ? "Pending replacement" : "None"}
              </span>
            )}
          </dd>
        </div>
      </dl>
    </Card>
  );
}
