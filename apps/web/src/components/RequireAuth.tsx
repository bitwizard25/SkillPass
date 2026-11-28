import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { workspacePath } from "../auth/home";

export function RequireAuth() {
  const { token, user } = useAuth();
  const location = useLocation();
  if (!token || !user) {
    return <Navigate to="/" replace />;
  }
  const home = workspacePath(user.role);
  if (location.pathname !== home) {
    return <Navigate to={home} replace />;
  }
  return <Outlet />;
}
