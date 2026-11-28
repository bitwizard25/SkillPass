import type { ReactNode } from "react";

export function Message({
  tone = "info",
  children,
}: {
  tone?: "info" | "error" | "ok";
  children: ReactNode;
}) {
  const cls =
    tone === "error"
      ? "border-bad bg-bad-bg text-bad"
      : tone === "ok"
        ? "border-ok bg-ok-bg text-ok"
        : "border-rule bg-manila text-ink";
  return (
    <div
      className={`rounded-sm border px-3 py-2 text-sm ${cls}`}
      role={tone === "error" ? "alert" : "status"}
    >
      {children}
    </div>
  );
}

export function PageShell({
  title,
  lede,
  children,
}: {
  title: string;
  lede?: string;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <header className="mb-6 border-b border-rule pb-4">
        <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-note">
          Skill register
        </p>
        <h1 className="mt-1 font-display text-3xl leading-tight text-ink sm:text-4xl">
          {title}
        </h1>
        {lede ? (
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-note">{lede}</p>
        ) : null}
      </header>
      <div className="space-y-5">{children}</div>
    </main>
  );
}

export function Section({
  title,
  hint,
  emphasis = false,
  children,
}: {
  title: string;
  hint?: string;
  emphasis?: boolean;
  children: ReactNode;
}) {
  const frame = emphasis
    ? "border-seal bg-field"
    : "border-rule bg-field/70";
  return (
    <section className={`rounded-sm border p-4 ${frame}`}>
      <h2 className="font-display text-2xl leading-none text-ink">{title}</h2>
      {hint ? <p className="mt-2 text-sm leading-relaxed text-note">{hint}</p> : null}
      <div className="mt-4 space-y-3">{children}</div>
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
    <label className="block text-sm text-ink">
      <span className="font-semibold">{label}</span>
      {hint ? (
        <span className="mt-0.5 block text-xs font-normal leading-relaxed text-note">
          {hint}
        </span>
      ) : null}
      <span className="mt-1.5 block">{children}</span>
    </label>
  );
}

export function StatusPill({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-sm border border-rule bg-manila px-2 py-0.5 font-mono text-[11px] uppercase tracking-wide text-ink">
      {children}
    </span>
  );
}

export const inputClass =
  "w-full rounded-sm border border-rule bg-field px-3 py-2 text-sm text-ink placeholder:text-note/70";

export const btnClass =
  "inline-flex items-center justify-center rounded-sm bg-seal px-4 py-2 text-sm font-semibold text-field hover:bg-[#7c2d12] disabled:cursor-not-allowed disabled:opacity-50";

export const btnSecondaryClass =
  "inline-flex items-center justify-center rounded-sm border border-ink/25 bg-field px-4 py-2 text-sm font-semibold text-ink hover:bg-manila disabled:cursor-not-allowed disabled:opacity-50";

export const btnDangerClass =
  "inline-flex items-center justify-center rounded-sm border border-bad bg-bad-bg px-4 py-2 text-sm font-semibold text-bad hover:bg-[#f3d4cc] disabled:cursor-not-allowed disabled:opacity-50";
