import type { UploadRowError } from "../api/types";

export function UploadErrors({ rows }: { rows: UploadRowError[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="overflow-x-auto">
      <p className="mb-2 text-sm font-semibold text-bad">
        Upload rejected (HTTP 422) — {rows.length}{" "}
        {rows.length === 1 ? "row" : "rows"}
      </p>
      <table className="w-full min-w-[28rem] border-collapse text-left text-sm">
        <caption className="sr-only">CSV validation errors</caption>
        <thead className="bg-manila text-ink">
          <tr>
            <th className="border border-rule px-2 py-1.5 font-semibold">Row</th>
            <th className="border border-rule px-2 py-1.5 font-semibold">Field</th>
            <th className="border border-rule px-2 py-1.5 font-semibold">Message</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((err, index) => (
            <tr key={`${err.row}-${err.field}-${index}`} className="bg-field">
              <td className="border border-rule px-2 py-1.5 font-mono">{err.row}</td>
              <td className="border border-rule px-2 py-1.5 font-mono">{err.field}</td>
              <td className="border border-rule px-2 py-1.5">{err.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
