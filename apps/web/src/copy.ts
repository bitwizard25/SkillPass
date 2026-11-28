import type { AuthUser } from "./api/types";

const ROLE_LABEL: Record<string, string> = {
  TRAINING_CENTRE: "Training Centre",
  DISTRICT_OFFICER: "District Officer",
  QUALITY_REVIEWER: "Quality Reviewer",
  STATE_OFFICER: "State Officer",
  CANDIDATE: "Candidate",
  PUBLIC: "Public Verify",
};

const ROLE_HINT: Record<string, string> = {
  TRAINING_CENTRE:
    "Create a draft batch, upload the candidate list, and submit it for review.",
  DISTRICT_OFFICER:
    "Approve, reject, or return a batch in district review, or delegate your seat.",
  QUALITY_REVIEWER:
    "Approve, reject, or return a quality-review batch, or publish a course rule version.",
  STATE_OFFICER:
    "Give final approval, cancel a certificate, or decide a name correction.",
  CANDIDATE: "Download your certificate or ask for a name correction.",
  PUBLIC: "Look up a certificate number. No sign-in.",
};

const PLACE: Record<string, string> = {
  "district-1": "District 1",
  "centre-1": "Centre A",
  "centre-2": "Centre B",
};

export function roleLabel(role: string): string {
  return ROLE_LABEL[role] ?? role;
}

export function roleHint(role: string): string {
  return ROLE_HINT[role] ?? "Switch to a demo role to continue.";
}

export function placeName(id: string | null, kind: "district" | "centre"): string {
  if (!id) return kind === "district" ? "No district" : "No centre";
  return PLACE[id] ?? id;
}

export function identityLine(user: AuthUser): string {
  return [
    user.name,
    roleLabel(user.role),
    placeName(user.centreId, "centre"),
    placeName(user.districtId, "district"),
  ].join(" · ");
}
