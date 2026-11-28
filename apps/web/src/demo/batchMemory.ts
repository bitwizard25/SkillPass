const KEY = "skillpass.web.batch";

export type TrackedBatch = {
  id: string;
  status: string;
  candidateCount: number;
  courseId: string;
};

export function readTrackedBatch(): TrackedBatch | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TrackedBatch;
    if (!parsed.id || !parsed.status) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeTrackedBatch(batch: TrackedBatch): void {
  sessionStorage.setItem(KEY, JSON.stringify(batch));
}
