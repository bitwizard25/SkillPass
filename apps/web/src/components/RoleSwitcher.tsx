import { DEMO_ACCOUNTS } from "../auth/demos";
import { useAuth } from "../auth/AuthContext";
import { identityLine, roleHint } from "../copy";

export function RoleSwitcher() {
  const { demoId, user, status, error, switchTo, logout } = useAuth();
  const signingIn = status === "loading";
  const hint = roleHint(user?.role ?? "PUBLIC");

  return (
    <header className="border-b border-rule bg-ink text-field">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <p className="font-display text-3xl leading-none tracking-tight">SkillPass</p>
          <p className="mt-2 text-sm text-field">
            {user ? identityLine(user) : "Not signed in · No district · No centre"}
          </p>
          <p className="mt-1 max-w-xl text-sm text-manila">{hint}</p>
          {user ? (
            <p className="mt-2 break-all font-mono text-[11px] text-manila">
              Account id {user.sub}
            </p>
          ) : null}
        </div>
        <div
          className="flex flex-wrap gap-1.5"
          role="group"
          aria-label="Demo role switcher"
        >
          {DEMO_ACCOUNTS.map((account) => {
            const active = demoId === account.id && !error;
            return (
              <button
                key={account.id}
                type="button"
                aria-pressed={active}
                disabled={signingIn}
                onClick={() => void switchTo(account.id)}
                className={`rounded-sm border px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                  active
                    ? "border-seal bg-seal text-field"
                    : "border-manila/40 bg-transparent text-field hover:bg-white/10"
                }`}
              >
                {account.label}
              </button>
            );
          })}
          {user ? (
            <button
              type="button"
              onClick={logout}
              className="rounded-sm border border-manila/40 px-2.5 py-1.5 text-xs font-semibold text-manila hover:bg-white/10"
            >
              Clear
            </button>
          ) : null}
        </div>
      </div>
      {signingIn ? (
        <p className="mx-auto max-w-6xl px-4 pb-3 text-sm text-manila sm:px-6" role="status">
          Signing in…
        </p>
      ) : null}
      {error ? (
        <p className="mx-auto max-w-6xl px-4 pb-3 text-sm text-[#fecaca] sm:px-6" role="alert">
          Login failed: {error}. Workflow must be up and the seed must have run
          (password123).
        </p>
      ) : null}
    </header>
  );
}
