import type { UserRole } from "../api/types";

export type DemoAccount = {
  id: string;
  label: string;
  shortRole: string;
  email: string | null;
  role: UserRole | "PUBLIC";
};

export const DEMO_ACCOUNTS: DemoAccount[] = [
  {
    id: "centre1",
    label: "Centre 1",
    shortRole: "TRAINING_CENTRE",
    email: "centre.a@skillpass.local",
    role: "TRAINING_CENTRE",
  },
  {
    id: "district1",
    label: "District Officer 1",
    shortRole: "DISTRICT_OFFICER",
    email: "district1.officer1@skillpass.local",
    role: "DISTRICT_OFFICER",
  },
  {
    id: "district2",
    label: "District Officer 2",
    shortRole: "DISTRICT_OFFICER",
    email: "district1.officer2@skillpass.local",
    role: "DISTRICT_OFFICER",
  },
  {
    id: "district3",
    label: "District 3",
    shortRole: "DISTRICT_OFFICER",
    email: "district1.officer3@skillpass.local",
    role: "DISTRICT_OFFICER",
  },
  {
    id: "quality",
    label: "Quality",
    shortRole: "QUALITY_REVIEWER",
    email: "quality@skillpass.local",
    role: "QUALITY_REVIEWER",
  },
  {
    id: "state",
    label: "State Officer",
    shortRole: "STATE_OFFICER",
    email: "state@skillpass.local",
    role: "STATE_OFFICER",
  },
  {
    id: "candidate1",
    label: "Candidate",
    shortRole: "CANDIDATE",
    email: "candidate1@skillpass.local",
    role: "CANDIDATE",
  },
  {
    id: "public",
    label: "Public",
    shortRole: "PUBLIC",
    email: null,
    role: "PUBLIC",
  },
];

export const DEMO_PASSWORD = "password123";

export const DEMO_DROPDOWN = [
  {
    id: "training_centre",
    label: "Training Centre",
    email: "demo_user_training_centre@example.com",
  },
  {
    id: "district_officer",
    label: "District Officer",
    email: "demo_user_district_officer@example.com",
  },
  {
    id: "quality_reviewer",
    label: "Quality Reviewer",
    email: "demo_user_quality_reviewer@example.com",
  },
  {
    id: "state_officer",
    label: "State Officer",
    email: "demo_user_state_officer@example.com",
  },
  {
    id: "candidate",
    label: "Candidate",
    email: "demo_user_candidate@example.com",
  },
  {
    id: "public",
    label: "Public Verify",
    email: null,
  },
] as const;
