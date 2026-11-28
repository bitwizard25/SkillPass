import { Link, Outlet } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { workspacePath } from "../auth/home";

export function PublicFrame() {
  const { user } = useAuth();
  const back = user ? workspacePath(user.role) : "/";
  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="border-b border-rule bg-ink text-field">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <Link to={back} className="font-display text-2xl leading-none">
            SkillPass
          </Link>
          <Link to={back} className="text-sm font-semibold text-manila">
            {user ? "Back to workspace" : "Sign in"}
          </Link>
        </div>
      </header>
      <main className="px-4 py-8">
        <Outlet />
      </main>
    </div>
  );
}
