import {
  Check,
  ChevronDown,
  Copy,
  LogOut,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../auth/AuthContext";
import { DEMO_ACCOUNTS } from "../auth/demos";
import { useServiceHealth } from "../hooks/useServiceHealth";

export function TopHeader() {
  const health = useServiceHealth(2000);
  const { demoId, user, status, error, switchTo, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const activeAccount =
    DEMO_ACCOUNTS.find((a) => a.id === demoId) ?? DEMO_ACCOUNTS[DEMO_ACCOUNTS.length - 1]!;
  const signingIn = status === "loading";

  useEffect(() => {
    function onDocClick(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  function copySub() {
    if (!user?.sub) return;
    void navigator.clipboard?.writeText(user.sub);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-3 px-4 lg:px-6">
        {/* Left: Brand */}
        <div className="flex shrink-0 items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-xs">
            <ShieldCheck className="h-4.5 w-4.5" />
          </div>
          <div className="leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-bold tracking-tight text-slate-900">
                SkillPass
              </span>
              <span className="hidden rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600 sm:inline-block">
                v1
              </span>
            </div>
            <p className="hidden text-[11px] text-slate-500 xl:block">
              Navodaya Skills Mission
            </p>
          </div>
        </div>

        {/* Center: Live Service Health Strip */}
        <div
          className="hidden items-center gap-1.5 md:flex"
          aria-label="Live service health"
        >
          {health.map((svc) => {
            const isUp = svc.up === true;
            const isDown = svc.up === false;
            return (
              <div
                key={svc.key}
                title={`${svc.label}: ${isUp ? "UP" : isDown ? "DOWN" : "CHECKING"}${svc.latencyMs !== null ? ` (${svc.latencyMs}ms)` : ""}`}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  isUp
                    ? "border-emerald-200 bg-emerald-50/70 text-emerald-800"
                    : isDown
                      ? "border-rose-200 bg-rose-50 text-rose-700"
                      : "border-slate-200 bg-slate-50 text-slate-500"
                }`}
              >
                <span className="relative flex h-2 w-2">
                  {isUp ? (
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  ) : null}
                  <span
                    className={`relative inline-flex h-2 w-2 rounded-full ${
                      isUp
                        ? "bg-emerald-500"
                        : isDown
                          ? "bg-rose-500"
                          : "bg-slate-400"
                    }`}
                  />
                </span>
                <span className="font-mono">{svc.label}</span>
                <span
                  className={`font-mono text-[10px] font-semibold ${
                    isUp
                      ? "text-emerald-700"
                      : isDown
                        ? "text-rose-700"
                        : "text-slate-400"
                  }`}
                >
                  {isUp ? "UP" : isDown ? "DOWN" : "…"}
                </span>
              </div>
            );
          })}
        </div>

        {/* Right: Demo Role Switcher Dropdown */}
        <div className="relative shrink-0" ref={menuRef}>
          <button
            type="button"
            disabled={signingIn}
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-haspopup="menu"
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800 shadow-xs transition-colors hover:bg-slate-50 disabled:opacity-60"
          >
            <UserCheck className="h-3.5 w-3.5 text-indigo-600" />
            <span className="font-semibold text-slate-900">
              {signingIn ? "Signing in…" : activeAccount.label}
            </span>
            <span className="hidden rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-indigo-700 sm:inline-block">
              {user ? user.role : "PUBLIC"}
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
          </button>

          {open ? (
            <div
              role="menu"
              className="absolute right-0 mt-2 w-72 origin-top-right rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg"
            >
              <div className="border-b border-slate-100 px-2.5 py-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Demo Persona
                </p>
                {user ? (
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-slate-900">
                        {user.name}
                      </p>
                      <p className="truncate font-mono text-[10px] text-slate-500">
                        {user.email}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={copySub}
                      title="Copy account UUID"
                      className="inline-flex items-center gap-1 rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 hover:bg-slate-50"
                    >
                      {copied ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-600" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          ID
                        </>
                      )}
                    </button>
                  </div>
                ) : (
                  <p className="mt-1 text-xs text-slate-500">
                    Unauthenticated public session
                  </p>
                )}
              </div>

              <div className="py-1">
                {DEMO_ACCOUNTS.map((account) => {
                  const isActive = demoId === account.id && !error;
                  return (
                    <button
                      key={account.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isActive}
                      onClick={() => {
                        setOpen(false);
                        void switchTo(account.id);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                        isActive
                          ? "bg-indigo-50 font-semibold text-indigo-700"
                          : "text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <span>{account.label}</span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {account.shortRole}
                      </span>
                    </button>
                  );
                })}
              </div>

              {user ? (
                <div className="border-t border-slate-100 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      logout();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Sign out to Public
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {error ? (
        <div className="border-t border-rose-200 bg-rose-50 px-4 py-1.5 text-center text-xs text-rose-700">
          Auth error: {error} (ensure workflow service is up & seeded)
        </div>
      ) : null}
    </header>
  );
}
