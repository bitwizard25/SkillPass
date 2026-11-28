import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { DEMO_DROPDOWN, DEMO_PASSWORD } from "../auth/demos";
import { workspacePath } from "../auth/home";
import { btnPrimaryClass, Field, inputClass } from "../components/ui";

export function LoginPage() {
  const { user, status, error, login, logout } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [demoChoice, setDemoChoice] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  if (user) {
    return <Navigate to={workspacePath(user.role)} replace />;
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    try {
      const signedIn = await login(email.trim(), password, {
        demoMode: false,
        demoId: "account",
      });
      navigate(workspacePath(signedIn.role));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Login failed");
    }
  }

  async function onDemo(id: string) {
    const account = DEMO_DROPDOWN.find((item) => item.id === id);
    if (!account) return;
    setFormError(null);
    setDemoChoice("");
    if (!account.email) {
      logout();
      navigate("/verify");
      return;
    }
    try {
      const signedIn = await login(account.email, DEMO_PASSWORD, {
        demoMode: true,
        demoId: account.id,
      });
      navigate(workspacePath(signedIn.role));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Demo login failed");
    }
  }

  const message = formError ?? error;

  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="border-b border-rule bg-ink text-field">
        <div className="mx-auto flex max-w-lg items-center justify-between px-4 py-4">
          <p className="font-display text-3xl leading-none">SkillPass</p>
          <Link to="/verify" className="text-sm font-semibold text-manila">
            Public Verify
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-lg px-4 py-10">
        <h1 className="font-display text-4xl leading-none">Sign in</h1>
        <p className="mt-3 text-sm text-note">
          Use the account issued to your centre, office, or candidate record.
        </p>
        <form onSubmit={(event) => void onSubmit(event)} className="mt-6 space-y-4">
          <Field label="Email">
            <input
              className={inputClass}
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </Field>
          <Field label="Password">
            <input
              className={inputClass}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </Field>
          {message ? (
            <p className="text-sm text-bad" role="alert">
              {message}
            </p>
          ) : null}
          <button type="submit" className={btnPrimaryClass} disabled={status === "loading"}>
            {status === "loading" ? "Signing in…" : "Sign in"}
          </button>
        </form>

        <div className="mt-8 border-t border-rule pt-6">
          <Field label="Try a demo" hint="Choosing a role signs that seeded account in and opens its workspace.">
            <select
              className={inputClass}
              aria-label="Try a demo"
              value={demoChoice}
              disabled={status === "loading"}
              onChange={(event) => {
                const next = event.target.value;
                if (!next) return;
                void onDemo(next);
              }}
            >
              <option value="">Choose a role</option>
              {DEMO_DROPDOWN.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </main>
    </div>
  );
}
