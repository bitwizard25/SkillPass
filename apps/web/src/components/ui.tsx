import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import type { ReactNode } from "react";

export const inputClass =
  "h-9 w-full rounded-sm border border-rule bg-field px-3 text-sm text-ink placeholder:text-note/70 disabled:cursor-not-allowed disabled:opacity-50";

export const btnPrimaryClass =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-sm bg-seal px-3.5 text-sm font-semibold text-field hover:bg-[#7c2d12] disabled:cursor-not-allowed disabled:opacity-50";

export const btnSecondaryClass =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-sm border border-ink/25 bg-field px-3.5 text-sm font-semibold text-ink hover:bg-manila disabled:cursor-not-allowed disabled:opacity-50";

export const btnDangerClass =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-sm border border-bad bg-bad-bg px-3.5 text-sm font-semibold text-bad hover:bg-[#f3d4cc] disabled:cursor-not-allowed disabled:opacity-50";

export function Card({
  title,
  subtitle,
  action,
  children,
  className = "",
}: {
  title?: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-sm border border-rule bg-field p-5 ${className}`}
    >
      {title || action ? (
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            {title ? (
              <h2 className="font-display text-xl leading-none text-ink">
                {title}
              </h2>
            ) : null}
            {subtitle ? (
              <p className="mt-1 text-sm text-note">{subtitle}</p>
            ) : null}
          </div>
          {action ? <div className="shrink-0">{action}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="block text-sm font-semibold text-ink">{label}</span>
      {hint ? (
        <span className="mt-0.5 block text-xs text-note">{hint}</span>
      ) : null}
      <span className="mt-1.5 block">{children}</span>
    </label>
  );
}

export type BadgeTone = "emerald" | "rose" | "amber" | "indigo" | "slate";

export function toneForStatus(status: string): BadgeTone {
  const s = status.toUpperCase();
  if (
    s === "UP" ||
    s === "VALID" ||
    s === "APPROVED" ||
    s === "ISSUED" ||
    s === "CONNECTED" ||
    s === "ACTIVE"
  ) {
    return "emerald";
  }
  if (
    s === "DOWN" ||
    s === "CANCELLED" ||
    s === "REJECTED" ||
    s === "FAILED" ||
    s === "OFFLINE"
  ) {
    return "rose";
  }
  if (
    s === "REPLACED" ||
    s === "PENDING" ||
    s === "DISTRICT_REVIEW" ||
    s === "QUALITY_REVIEW" ||
    s === "STATE_REVIEW" ||
    s === "ESCALATED" ||
    s === "RETURNED"
  ) {
    return "amber";
  }
  if (s === "SUBMITTED" || s === "DECISION_RECORDED") {
    return "indigo";
  }
  return "slate";
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  emerald: "border-emerald-200 bg-emerald-50 text-emerald-700",
  rose: "border-rose-200 bg-rose-50 text-rose-700",
  amber: "border-amber-200 bg-amber-50 text-amber-800",
  indigo: "border-seal/30 bg-manila text-seal",
  slate: "border-rule bg-manila text-ink",
};

export function StatusBadge({
  status,
  tone,
  className = "",
}: {
  status: string;
  tone?: BadgeTone;
  className?: string;
}) {
  const resolved = tone ?? toneForStatus(status);
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-wide ${TONE_CLASSES[resolved]} ${className}`}
    >
      {status}
    </span>
  );
}

export function AlertBanner({
  tone = "info",
  message,
  onDismiss,
}: {
  tone?: "info" | "success" | "error";
  message: string;
  onDismiss?: () => void;
}) {
  const styles =
    tone === "error"
      ? "border-bad bg-bad-bg text-bad"
      : tone === "success"
        ? "border-ok bg-ok-bg text-ok"
        : "border-rule bg-manila text-ink";

  const Icon =
    tone === "error"
      ? AlertCircle
      : tone === "success"
        ? CheckCircle2
        : Info;

  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`flex items-start justify-between gap-3 rounded-sm border px-4 py-3 text-sm ${styles}`}
    >
      <div className="flex items-start gap-2.5">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" />
        <span className="leading-snug">{message}</span>
      </div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss message"
          className="rounded-md p-0.5 opacity-70 hover:bg-black/5 hover:opacity-100"
        >
          <X className="h-4 w-4" />
        </button>
      ) : null}
    </div>
  );
}
