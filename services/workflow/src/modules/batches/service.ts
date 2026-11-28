import { parse } from "csv-parse/sync";
import * as XLSX from "xlsx";
import {
  DomainError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@skillpass/contracts";
import type { AuthenticatedUser } from "../auth/service.js";
import type { CoursesService } from "../courses/service.js";
import type { CourseRules } from "../courses/schema.js";
import type { BatchesRepository } from "./repository.js";
import type { BatchRow } from "./schema.js";
import { getDb } from "../../common/db.js";

export type UploadRowError = {
  row: number;
  field: string;
  message: string;
};

export type ParsedCandidateRow = {
  name: string;
  phone: string;
  attendancePct: number;
  marksPct: number;
  practicalMarks: number | null;
};

const VISIBLE_BATCH_LIMIT = 80;

export class BatchesService {
  constructor(
    private readonly repo: BatchesRepository,
    private readonly courses: CoursesService,
  ) {}

  async listVisibleBatches(user: AuthenticatedUser): Promise<BatchRow[]> {
    const rows = await this.repo.listRecent(VISIBLE_BATCH_LIMIT);
    return rows.filter((batch) => batchVisibleTo(user, batch));
  }

  async createDraftBatch(
    user: AuthenticatedUser,
    input: { courseId: string },
  ): Promise<BatchRow> {
    if (user.role !== "TRAINING_CENTRE") {
      throw new ForbiddenError("Only training centres can create batches");
    }
    if (!user.centreId || !user.districtId) {
      throw new ValidationError("Training centre must have centreId and districtId");
    }
    return this.repo.insertBatch({
      courseId: input.courseId,
      centreId: user.centreId,
      districtId: user.districtId,
      createdBy: user.id,
    });
  }

  async uploadCandidates(
    user: AuthenticatedUser,
    batchId: string,
    file: { buffer: Buffer; originalname: string },
  ): Promise<{ batch: BatchRow; candidateCount: number }> {
    const batch = await this.repo.findById(batchId);
    if (!batch) throw new NotFoundError("Batch not found");
    if (batch.status !== "DRAFT") {
      throw new ValidationError("Candidates can only be uploaded to DRAFT batches");
    }
    if (user.role !== "TRAINING_CENTRE" || user.centreId !== batch.centreId) {
      throw new ForbiddenError("Not allowed to upload to this batch");
    }

    const parsedRows = parseCandidateFile(file);
    const ruleVersion = await this.courses.getLatestRuleVersion(batch.courseId);
    const errors = validateAllRows(parsedRows, ruleVersion.rulesJsonb);
    if (errors.length > 0) {
      throw new DomainError("Candidate upload validation failed", {
        code: "VALIDATION_ERROR",
        statusCode: 422,
        details: { errors },
      });
    }

    const evaluated = parsedRows.map((row) =>
      evaluateCandidate(row, ruleVersion.rulesJsonb),
    );

    const db = getDb();
    const updated = await db.transaction(async (tx) => {
      await this.repo.deleteCandidates(batchId, tx);
      await this.repo.bulkInsertCandidates(
        evaluated.map((row) => ({
          batchId,
          name: row.name,
          phone: row.phone,
          attendancePct: row.attendancePct.toFixed(2),
          marksPct: row.marksPct.toFixed(2),
          practicalMarks:
            row.practicalMarks === null ? null : row.practicalMarks.toFixed(2),
          qualifies: row.qualifies,
          evaluationReason: row.evaluationReason,
        })),
        tx,
      );
      return this.repo.updateBatch(
        batchId,
        {
          ruleVersionId: ruleVersion.id,
          candidateCount: evaluated.length,
        },
        tx,
      );
    });

    return { batch: updated, candidateCount: evaluated.length };
  }
}

function batchVisibleTo(user: AuthenticatedUser, batch: BatchRow): boolean {
  if (user.role === "TRAINING_CENTRE") {
    return user.centreId === batch.centreId;
  }
  if (user.role === "DISTRICT_OFFICER") {
    return user.districtId === batch.districtId && batch.status !== "DRAFT";
  }
  if (user.role === "QUALITY_REVIEWER") {
    return batch.status === "QUALITY_REVIEW" || batch.status === "APPROVED";
  }
  if (user.role === "STATE_OFFICER") {
    return (
      batch.status === "STATE_REVIEW" ||
      batch.status === "APPROVED" ||
      batch.status === "REJECTED" ||
      batch.status === "RETURNED"
    );
  }
  return false;
}

function parseCandidateFile(file: {
  buffer: Buffer;
  originalname: string;
}): ParsedCandidateRow[] {
  const name = file.originalname.toLowerCase();
  if (name.endsWith(".csv")) {
    const records = parse(file.buffer, {
      columns: true,
      skip_empty_lines: true,
      trim: true,
    }) as Record<string, string>[];
    return records.map(mapRecord);
  }
  if (name.endsWith(".xlsx") || name.endsWith(".xls")) {
    const workbook = XLSX.read(file.buffer, { type: "buffer" });
    const sheet = workbook.Sheets[workbook.SheetNames[0] ?? ""];
    if (!sheet) return [];
    const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: "",
    });
    return records.map((r) =>
      mapRecord(
        Object.fromEntries(
          Object.entries(r).map(([k, v]) => [k, String(v)]),
        ),
      ),
    );
  }
  throw new ValidationError("Unsupported file type; use CSV or XLSX");
}

function mapRecord(record: Record<string, string>): ParsedCandidateRow {
  const attendance = Number(record.attendance_pct ?? record.attendancePct);
  const marks = Number(record.marks_pct ?? record.marksPct);
  const practicalRaw = record.practical_marks ?? record.practicalMarks ?? "";
  return {
    name: (record.name ?? "").trim(),
    phone: (record.phone ?? "").trim(),
    attendancePct: attendance,
    marksPct: marks,
    practicalMarks:
      practicalRaw === "" ? null : Number(practicalRaw),
  };
}

function validateAllRows(
  rows: ParsedCandidateRow[],
  rules: CourseRules,
): UploadRowError[] {
  const errors: UploadRowError[] = [];
  const phones = new Set<string>();

  rows.forEach((row, index) => {
    const rowNum = index + 2;
    if (!row.name) {
      errors.push({ row: rowNum, field: "name", message: "name is required" });
    }
    if (!isValidPhone(row.phone)) {
      errors.push({
        row: rowNum,
        field: "phone",
        message: "phone must be 10 digits",
      });
    } else if (phones.has(row.phone)) {
      errors.push({
        row: rowNum,
        field: "phone",
        message: "duplicate phone in sheet",
      });
    } else {
      phones.add(row.phone);
    }
    if (!inPctBounds(row.attendancePct)) {
      errors.push({
        row: rowNum,
        field: "attendance_pct",
        message: "must be between 0 and 100",
      });
    }
    if (!inPctBounds(row.marksPct)) {
      errors.push({
        row: rowNum,
        field: "marks_pct",
        message: "must be between 0 and 100",
      });
    }
    if (rules.requiresPractical) {
      if (row.practicalMarks === null || !inPctBounds(row.practicalMarks)) {
        errors.push({
          row: rowNum,
          field: "practical_marks",
          message: "practical marks required (0-100)",
        });
      }
    } else if (
      row.practicalMarks !== null &&
      !inPctBounds(row.practicalMarks)
    ) {
      errors.push({
        row: rowNum,
        field: "practical_marks",
        message: "must be between 0 and 100",
      });
    }
  });

  return errors;
}

function evaluateCandidate(
  row: ParsedCandidateRow,
  rules: CourseRules,
): ParsedCandidateRow & { qualifies: boolean; evaluationReason: string } {
  const reasons: string[] = [];
  if (row.attendancePct < rules.minAttendancePct) {
    reasons.push("attendance below minimum");
  }
  if (row.marksPct < rules.minMarksPct) {
    reasons.push("marks below minimum");
  }
  if (
    rules.requiresPractical &&
    (row.practicalMarks === null ||
      row.practicalMarks < rules.minPracticalMarks)
  ) {
    reasons.push("practical marks below minimum");
  }
  return {
    ...row,
    qualifies: reasons.length === 0,
    evaluationReason: reasons.length === 0 ? "meets all rules" : reasons.join("; "),
  };
}

function isValidPhone(phone: string): boolean {
  return /^\d{10}$/.test(phone);
}

function inPctBounds(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 100;
}
