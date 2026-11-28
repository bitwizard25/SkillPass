import type { UserRole } from "../api/types";

export function workspacePath(role: UserRole | "PUBLIC"): string {
  if (role === "TRAINING_CENTRE") return "/centre";
  if (role === "CANDIDATE") return "/candidate";
  if (role === "PUBLIC") return "/verify";
  return "/officer";
}
