import { useState } from "react";
import { Link, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { identityLine, roleLabel } from "../copy";

export function WorkspaceShell() {
  const { user, demoMode, logout } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);

  function onLogout() {
    logout();
    navigate("/");
  }

  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="border-b border-rule bg-ink text-field">
        <div className="mx-auto flex max-w-6xl items-start justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <p className="font-display text-3xl leading-none">SkillPass</p>
            <p className="mt-2 text-sm text-field">
              {user ? identityLine(user) : "Signed in"}
            </p>
          </div>
          <div className="relative">
            <button
              type="button"
              className="rounded-sm border border-manila/40 px-3 py-1.5 text-xs font-semibold"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
            >
              Account
            </button>
            {menuOpen ? (
              <div className="absolute right-0 z-20 mt-2 w-44 border border-rule bg-field p-1 text-ink shadow-sm">
                <Link
                  to="/verify"
                  className="block rounded-sm px-3 py-2 text-sm font-semibold hover:bg-manila"
                  onClick={() => setMenuOpen(false)}
                >
                  Public Verify
                </Link>
                <button
                  type="button"
                  className="block w-full rounded-sm px-3 py-2 text-left text-sm font-semibold hover:bg-manila"
                  onClick={onLogout}
                >
                  Back to login
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </header>
      {demoMode && user ? (
        <div className="flex items-center justify-between gap-3 bg-manila px-4 py-2 text-sm font-semibold text-ink sm:px-6">
          <p>Demo · {roleLabel(user.role)}</p>
          <button type="button" className="underline" onClick={onLogout}>
            Back to login
          </button>
        </div>
      ) : null}
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <Outlet />
      </main>
    </div>
  );
}
