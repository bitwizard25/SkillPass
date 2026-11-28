export type UserRole =
  | "TRAINING_CENTRE"
  | "DISTRICT_OFFICER"
  | "QUALITY_REVIEWER"
  | "STATE_OFFICER"
  | "CANDIDATE";

export type AuthUser = {
  sub: string;
  email: string;
  role: UserRole;
  districtId: string | null;
  centreId: string | null;
  name: string;
};

export type LoginResponse = {
  token: string;
  user: AuthUser;
};

export type UploadRowError = {
  row: number;
  field: string;
  message: string;
};

export type Batch = {
  id: string;
  courseId: string;
  centreId: string;
  districtId: string;
  status: string;
  candidateCount: number;
  version: number;
  ruleVersionId?: string | null;
};

export type CourseRules = {
  minAttendancePct: number;
  minMarksPct: number;
  requiresPractical: boolean;
  minPracticalMarks: number;
};

export type CourseSummary = {
  id: string;
  code: string;
  name: string;
  rules: CourseRules | null;
};

export type IssuedCertificate = {
  certificateNumber: string;
  candidateName: string;
  courseName: string;
  status: string;
  batchId: string;
  issuedAt: string;
};

export type VerifyResult = {
  certificateNumber: string;
  status: string;
  candidateName: string;
  courseName: string;
  issuedAt: string | null;
  replacedByNumber: string | null;
};

export type BulkVerifyItem = {
  certificateNumber: string;
  found: boolean;
  status?: string;
  candidateName?: string;
  courseName?: string;
  issuedAt?: string | null;
  replacedByNumber?: string | null;
};

export type BulkVerifyResponse = {
  partner?: string;
  count?: number;
  results: BulkVerifyItem[];
  latencyMs: number;
};

export type ServiceHealthKey =
  | "workflow"
  | "issuance"
  | "verification"
  | "notification"
  | "mock-providers";

export type ServiceHealthStatus = {
  key: ServiceHealthKey;
  label: string;
  up: boolean | null;
  latencyMs: number | null;
};

export type ChaosConfig = {
  whatsappFailRate?: number;
  whatsappOffline?: boolean;
  smsFailRate?: number;
  smsOffline?: boolean;
  partnerOffline?: Record<string, boolean>;
  delayMs?: number;
};

export type ChaosLog = {
  at?: string;
  channel?: string;
  path?: string;
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
  [key: string]: unknown;
};

export type AppliedChaos = {
  whatsappFailRate: number;
  whatsappOffline: boolean;
  smsFailRate: number;
  smsOffline: boolean;
  partnerOffline: Record<string, boolean>;
  delayMs: number;
};

export type ChaosMutationResult = {
  ok: boolean;
  config: AppliedChaos;
};

export type StreamEvent = {
  eventId?: string;
  eventType?: string;
  type?: string;
  correlationId?: string;
  aggregateId?: string;
  occurredAt?: string;
  receivedAt?: string;
  payload?: Record<string, unknown>;
  [key: string]: unknown;
};

export type ApiErrorBody = {
  message?: string;
  error?: string;
  code?: string;
  retryAfter?: number;
  errors?: UploadRowError[];
  details?: unknown;
};
