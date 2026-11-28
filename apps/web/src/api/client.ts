import type {
  ApiErrorBody,
  Batch,
  BulkVerifyItem,
  BulkVerifyResponse,
  ChaosConfig,
  ChaosLog,
  ChaosMutationResult,
  CourseSummary,
  IssuedCertificate,
  LoginResponse,
  ServiceHealthKey,
  UploadRowError,
  VerifyResult,
} from "./types";

export class ApiError extends Error {
  readonly status: number;
  readonly body: ApiErrorBody;
  readonly uploadErrors: UploadRowError[] | null;

  constructor(status: number, body: ApiErrorBody) {
    super(body.message ?? body.error ?? `HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
    this.uploadErrors = Array.isArray(body.errors) ? body.errors : null;
  }
}

export function formatHttpError(err: unknown, fallback = "Request failed"): string {
  if (err instanceof ApiError) {
    const raw = err.message || "";
    if (isHtmlString(raw)) {
      return `HTTP ${err.status}: Upstream service returned an HTML error page (service may be down or restarting).`;
    }
    return `HTTP ${err.status}: ${raw}`;
  }
  if (err instanceof Error) {
    if (isHtmlString(err.message)) {
      return `${fallback}: Upstream service returned an HTML error page.`;
    }
    return err.message;
  }
  return fallback;
}

function isHtmlString(value: string): boolean {
  const trimmed = value.trim().toLowerCase();
  return (
    trimmed.startsWith("<!doctype") ||
    trimmed.startsWith("<html") ||
    (trimmed.includes("<html") && trimmed.includes("</html>")) ||
    (trimmed.includes("<head>") && trimmed.includes("<body>"))
  );
}

function sanitizeNonJsonError(status: number, text: string): ApiErrorBody {
  if (isHtmlString(text)) {
    const titleMatch = text.match(/<title[^>]*>([^<]+)<\/title>/i);
    const title = titleMatch?.[1]?.trim();
    if (status === 502 || status === 503 || status === 504) {
      return {
        message: title
          ? `${title} — upstream service unavailable`
          : `Upstream service unavailable (HTTP ${status})`,
      };
    }
    return {
      message: title
        ? `${title} (HTTP ${status})`
        : `Unexpected HTML response from server (HTTP ${status})`,
    };
  }
  const compact = text.replace(/\s+/g, " ").trim();
  return {
    message: compact.length > 220 ? `${compact.slice(0, 220)}…` : compact,
  };
}

function authHeaders(token: string | null): HeadersInit {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function parseJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return sanitizeNonJsonError(res.status, text);
  }
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  token: string | null = null,
): Promise<T> {
  const headers = new Headers(init.headers);
  const auth = authHeaders(token);
  for (const [k, v] of Object.entries(auth)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, { ...init, headers });
  const body = (await parseJson(res)) as ApiErrorBody;
  if (!res.ok) {
    throw new ApiError(res.status, body);
  }
  return body as T;
}

export function listCourses(token: string): Promise<CourseSummary[]> {
  return request<{ courses?: CourseSummary[] }>("/api/v1/courses", {}, token).then(
    (body) => body.courses ?? [],
  );
}

export function listBatches(token: string): Promise<Batch[]> {
  return request<{ batches?: Batch[] }>("/api/v1/batches", {}, token).then(
    (body) => body.batches ?? [],
  );
}

export function listIssuedCertificates(
  token: string,
  batchId: string,
): Promise<IssuedCertificate[]> {
  const query = new URLSearchParams({ batchId });
  return request<{ items?: IssuedCertificate[] }>(
    `/issuance/api/v1/certificates?${query.toString()}`,
    {},
    token,
  ).then((body) => body.items ?? []);
}

export function login(email: string, password: string): Promise<LoginResponse> {
  return request<LoginResponse>("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function createBatch(
  token: string,
  courseId: string,
): Promise<Batch> {
  return request<Batch>(
    "/api/v1/batches",
    { method: "POST", body: JSON.stringify({ courseId }) },
    token,
  );
}

export function uploadCandidates(
  token: string,
  batchId: string,
  file: File,
): Promise<{ batch: Batch; candidateCount: number }> {
  const form = new FormData();
  form.append("file", file);
  return request(
    `/api/v1/batches/${batchId}/candidates/upload`,
    { method: "POST", body: form },
    token,
  );
}

export function submitBatch(token: string, batchId: string): Promise<Batch> {
  return request<Batch>(
    `/api/v1/batches/${batchId}/submit`,
    { method: "POST", body: "{}" },
    token,
  );
}

export function decideBatch(
  token: string,
  batchId: string,
  decision: "approve" | "reject" | "return",
  reason?: string,
  expectedVersion?: number,
  actAsDelegatorId?: string,
): Promise<unknown> {
  const body: Record<string, unknown> = { decision };
  if (reason !== undefined && reason !== "") body.reason = reason;
  if (expectedVersion !== undefined) body.expectedVersion = expectedVersion;
  if (actAsDelegatorId) body.actAsDelegatorId = actAsDelegatorId;
  return request(
    `/api/v1/batches/${batchId}/decisions`,
    { method: "POST", body: JSON.stringify(body) },
    token,
  );
}

export function createDelegation(
  token: string,
  input: {
    delegateId: string;
    districtId: string;
    startsAt: string;
    expiresAt: string;
  },
): Promise<unknown> {
  return request(
    "/api/v1/delegations",
    { method: "POST", body: JSON.stringify(input) },
    token,
  );
}

export function createCourseRules(
  token: string,
  courseId: string,
  rules: {
    minAttendancePct: number;
    minMarksPct: number;
    requiresPractical: boolean;
    minPracticalMarks: number;
  },
): Promise<unknown> {
  return request(
    `/api/v1/courses/${courseId}/rules`,
    { method: "POST", body: JSON.stringify(rules) },
    token,
  );
}

export function cancelCertificate(
  token: string,
  certNo: string,
  reason: string,
): Promise<unknown> {
  return request(
    `/api/v1/certificates/${encodeURIComponent(certNo)}/cancel`,
    { method: "POST", body: JSON.stringify({ reason }) },
    token,
  );
}

export function submitCorrection(
  token: string,
  input: {
    certNo: string;
    correctedName: string;
    reason: string;
    certificateId?: string;
  },
): Promise<unknown> {
  return request(
    "/api/v1/corrections",
    { method: "POST", body: JSON.stringify(input) },
    token,
  );
}

export function decideCorrection(
  token: string,
  correctionId: string,
  decision: "approve" | "reject",
  reason?: string,
): Promise<unknown> {
  const body: Record<string, unknown> = { decision };
  if (reason !== undefined && reason !== "") body.reason = reason;
  return request(
    `/api/v1/corrections/${correctionId}/decide`,
    { method: "POST", body: JSON.stringify(body) },
    token,
  );
}

export function verifyCertificate(certNo: string): Promise<VerifyResult> {
  return request<VerifyResult>(
    `/api/v1/verify/${encodeURIComponent(certNo)}`,
  );
}

export async function bulkVerifyCertificates(
  apiKey: string,
  certificateNumbers: string[],
): Promise<BulkVerifyResponse> {
  const started = performance.now();
  const res = await fetch("/api/v1/partner/verify/bulk", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": apiKey,
    },
    body: JSON.stringify({ certificateNumbers }),
  });
  const latencyMs = Math.round(performance.now() - started);
  const body = (await parseJson(res)) as ApiErrorBody & {
    partner?: string;
    count?: number;
    results?: BulkVerifyItem[];
  };
  if (!res.ok) {
    throw new ApiError(res.status, body);
  }
  return {
    ...(typeof body.partner === "string" ? { partner: body.partner } : {}),
    ...(typeof body.count === "number" ? { count: body.count } : {}),
    results: Array.isArray(body.results) ? body.results : [],
    latencyMs,
  };
}

export async function rebuildVerificationDb(): Promise<{
  replayed: number;
  latencyMs: number;
}> {
  const started = performance.now();
  const data = await request<{ replayed?: number }>(
    "/verification/internal/rebuild",
    { method: "POST", body: "{}" },
  );
  const latencyMs = Math.round(performance.now() - started);
  return {
    replayed: typeof data.replayed === "number" ? data.replayed : 0,
    latencyMs,
  };
}

export async function checkServiceHealth(
  service: ServiceHealthKey,
): Promise<{ up: boolean; latencyMs: number }> {
  const started = performance.now();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 1600);
  try {
    const res = await fetch(`/health/${service}`, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });
    const latencyMs = Math.round(performance.now() - started);
    if (!res.ok) return { up: false, latencyMs };
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("application/json")) {
      return { up: false, latencyMs };
    }
    const body = (await res.json()) as { ok?: boolean };
    return { up: Boolean(body.ok), latencyMs };
  } catch {
    return { up: false, latencyMs: Math.round(performance.now() - started) };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function listMyCertificates(
  token: string,
): Promise<{ items: unknown[]; unavailable: boolean; message?: string }> {
  const candidates = [
    "/issuance/api/v1/certificates/mine",
    "/issuance/api/v1/certs/mine",
    "/api/v1/certificates/mine",
  ];
  for (const path of candidates) {
    try {
      const data = await request<unknown>(path, {}, token);
      if (Array.isArray(data)) {
        return { items: data, unavailable: false };
      }
      if (
        data &&
        typeof data === "object" &&
        "items" in data &&
        Array.isArray((data as { items: unknown[] }).items)
      ) {
        return { items: (data as { items: unknown[] }).items, unavailable: false };
      }
      return { items: [data], unavailable: false };
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 501)) {
        continue;
      }
      if (err instanceof TypeError) continue;
      continue;
    }
  }
  return {
    items: [],
    unavailable: true,
    message: "No certificate list API available — enter a cert number below.",
  };
}

export async function downloadCertificate(
  token: string,
  certNo: string,
): Promise<{ ok: boolean; url?: string; message: string }> {
  try {
    const link = await request<{ token?: string; exp?: number }>(
      `/issuance/api/v1/certificates/${encodeURIComponent(certNo)}/link`,
      {},
      token,
    );
    if (link.token && link.exp) {
      const url =
        `/issuance/api/v1/certificates/${encodeURIComponent(certNo)}/download` +
        `?token=${encodeURIComponent(link.token)}&exp=${link.exp}`;
      return { ok: true, url, message: "Download ready" };
    }
  } catch (err) {
    if (err instanceof ApiError && err.status !== 404 && err.status !== 501) {
      throw err;
    }
  }

  const paths = [
    `/issuance/api/v1/certificates/${encodeURIComponent(certNo)}/download`,
    `/issuance/api/v1/certs/${encodeURIComponent(certNo)}/download`,
    `/api/v1/certificates/${encodeURIComponent(certNo)}/download`,
  ];
  for (const path of paths) {
    try {
      const res = await fetch(path, {
        headers: authHeaders(token),
      });
      if (res.status === 404 || res.status === 501) continue;
      if (!res.ok) {
        const body = (await parseJson(res)) as ApiErrorBody;
        throw new ApiError(res.status, body);
      }
      const contentType = res.headers.get("content-type") ?? "";
      if (contentType.includes("application/json")) {
        const body = (await parseJson(res)) as {
          url?: string;
          signedUrl?: string;
          downloadUrl?: string;
        };
        const url = body.url ?? body.signedUrl ?? body.downloadUrl;
        if (url) return { ok: true, url, message: "Signed URL ready" };
        return { ok: true, message: JSON.stringify(body) };
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      return { ok: true, url, message: "Download ready" };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      continue;
    }
  }
  return {
    ok: false,
    message: "Download endpoint not available on issuance/workflow yet.",
  };
}

export function setChaosConfig(
  config: ChaosConfig,
): Promise<ChaosMutationResult> {
  return request<ChaosMutationResult>("/chaos/config", {
    method: "POST",
    body: JSON.stringify(config),
  });
}

export function getChaosLogs(): Promise<ChaosLog[] | { logs: ChaosLog[] }> {
  return request("/chaos/logs");
}

export function resetChaos(): Promise<ChaosMutationResult> {
  return request<ChaosMutationResult>("/chaos/reset", {
    method: "POST",
    body: "{}",
  });
}

export function eventsStreamUrl(token: string | null): string {
  if (token) {
    return `/api/v1/events/stream?access_token=${encodeURIComponent(token)}`;
  }
  return "/api/v1/events/stream";
}
