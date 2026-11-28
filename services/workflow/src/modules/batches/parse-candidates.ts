import { parse } from "csv-parse/sync";
import * as XLSX from "xlsx";
import { ValidationError } from "@skillpass/contracts";
import type { CourseRules } from "../courses/schema.js";

export type RawCandidateRow = {
  row: number;
  name: string;
  phone: string;
  attendancePct: number;
  marksPct: number;
  practicalMarks: number | null;
};

export type RowError = { row: number; field: string; message: string };

export type EvaluatedCandidate = RawCandidateRow & {
  qualifies: boolean;
  evaluationReason: string;
};

export function parseCandidateFile(
  buffer: Buffer,
  filename: string,
): RawCandidateRow[] {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".csv")) {
    return parseCsv(buffer);
  }
  if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    return parseXlsx(buffer);
  }
  throw new ValidationError("Unsupported file type; use CSV or XLSX");
}

function parseCsv(buffer: Buffer): RawCandidateRow[] {
  const records = parse(buffer, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  }) as Record<string, string>[];

  return records.map((record, index) =>
    normalizeRecord(record, index + 2),
  );
}

function parseXlsx(buffer: Buffer): RawCandidateRow[] {
  const workbook = XLSX.read(buffer, { type: "buffer" });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) return [];
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) return [];
  const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: "",
  });
  return records.map((record, index) =>
    normalizeRecord(stringifyRecord(record), index + 2),
  );
}

function stringifyRecord(
  record: Record<string, unknown>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(record)) {
    out[key] = value == null ? "" : String(value);
  }
  return out;
}

function normalizeRecord(
  record: Record<string, string>,
  row: number,
): RawCandidateRow {
  const name = pick(record, ["name", "Name", "candidate_name"]);
  const phone = pick(record, ["phone", "Phone", "mobile"]);
  const attendanceRaw = pick(record, [
    "attendance_pct",
    "attendancePct",
    "attendance",
  ]);
  const marksRaw = pick(record, ["marks_pct", "marksPct", "marks"]);
  const practicalRaw = pick(record, [
    "practical_marks",
    "practicalMarks",
    "practical",
  ]);

  return {
    row,
    name,
    phone,
    attendancePct: Number(attendanceRaw),
    marksPct: Number(marksRaw),
    practicalMarks:
      practicalRaw.trim() === "" ? null : Number(practicalRaw),
  };
}

function pick(record: Record<string, string>, keys: string[]): string {
  for (const key of keys) {
    if (record[key] !== undefined) return String(record[key]).trim();
  }
  return "";
}

export function validateCandidateRows(
  rows: RawCandidateRow[],
  rules: CourseRules,
): { errors: RowError[]; evaluated: EvaluatedCandidate[] } {
  const errors: RowError[] = [];
  const phones = new Set<string>();
  const evaluated: EvaluatedCandidate[] = [];

  for (const row of rows) {
    if (!row.name) {
      errors.push({ row: row.row, field: "name", message: "name is required" });
    }
    if (!isValidPhone(row.phone)) {
      errors.push({
        row: row.row,
        field: "phone",
        message: "phone must be 10 digits",
      });
    } else if (phones.has(row.phone)) {
      errors.push({
        row: row.row,
        field: "phone",
        message: "duplicate phone in sheet",
      });
    } else {
      phones.add(row.phone);
    }

    pushPctError(errors, row.row, "attendance_pct", row.attendancePct);
    pushPctError(errors, row.row, "marks_pct", row.marksPct);

    if (rules.requiresPractical) {
      if (row.practicalMarks == null || Number.isNaN(row.practicalMarks)) {
        errors.push({
          row: row.row,
          field: "practical_marks",
          message: "practical marks required",
        });
      } else {
        pushPctError(errors, row.row, "practical_marks", row.practicalMarks);
      }
    } else if (
      row.practicalMarks != null &&
      !Number.isNaN(row.practicalMarks)
    ) {
      pushPctError(errors, row.row, "practical_marks", row.practicalMarks);
    }

    const evaluation = evaluateAgainstRules(row, rules);
    evaluated.push({ ...row, ...evaluation });
  }

  return { errors, evaluated };
}

function pushPctError(
  errors: RowError[],
  row: number,
  field: string,
  value: number,
): void {
  if (Number.isNaN(value) || value < 0 || value > 100) {
    errors.push({
      row,
      field,
      message: `${field} must be between 0 and 100`,
    });
  }
}

function isValidPhone(phone: string): boolean {
  return /^\d{10}$/.test(phone);
}

function evaluateAgainstRules(
  row: RawCandidateRow,
  rules: CourseRules,
): { qualifies: boolean; evaluationReason: string } {
  if (row.attendancePct < rules.minAttendancePct) {
    return {
      qualifies: false,
      evaluationReason: `attendance below ${rules.minAttendancePct}`,
    };
  }
  if (row.marksPct < rules.minMarksPct) {
    return {
      qualifies: false,
      evaluationReason: `marks below ${rules.minMarksPct}`,
    };
  }
  if (
    rules.requiresPractical &&
    (row.practicalMarks == null ||
      row.practicalMarks < rules.minPracticalMarks)
  ) {
    return {
      qualifies: false,
      evaluationReason: `practical marks below ${rules.minPracticalMarks}`,
    };
  }
  return { qualifies: true, evaluationReason: "meets course rules" };
}
