import { Download } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  downloadCertificate,
  formatHttpError,
  listIssuedCertificates,
} from "../api/client";
import type { IssuedCertificate } from "../api/types";
import { btnPrimaryClass, btnSecondaryClass, Card } from "./ui";

export function IssuedCertificates({
  token,
  batchIds,
}: {
  token: string;
  batchIds: string[];
}) {
  const [items, setItems] = useState<IssuedCertificate[]>([]);
  const [note, setNote] = useState("Looking up issued certificates…");
  const [error, setError] = useState<string | null>(null);
  const [busyNo, setBusyNo] = useState<string | null>(null);
  const batchKey = batchIds.join("|");

  useEffect(() => {
    if (!batchKey) {
      setItems([]);
      setNote("");
      return;
    }
    const ids = batchKey.split("|").filter(Boolean);
    let cancelled = false;
    async function load() {
      try {
        const groups = await Promise.all(
          ids.map((batchId) => listIssuedCertificates(token, batchId)),
        );
        if (cancelled) return;
        const flat = groups.flat();
        setItems(flat);
        setError(null);
        setNote(
          flat.length === 0
            ? "Batch is approved. Certificate numbers appear here as soon as issuance finishes."
            : "",
        );
      } catch (err) {
        if (cancelled) return;
        setError(formatHttpError(err, "Could not load certificates"));
      }
    }
    void load();
    const timer = window.setInterval(() => void load(), 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [token, batchKey]);

  async function onDownload(certNo: string) {
    setBusyNo(certNo);
    setError(null);
    try {
      const result = await downloadCertificate(token, certNo);
      if (result.url) window.open(result.url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(formatHttpError(err, "Download failed"));
    } finally {
      setBusyNo(null);
    }
  }

  if (!batchKey) return null;

  return (
    <Card
      title="Issued certificates"
      subtitle="Each qualifying candidate gets a certificate number. Open the PDF, then paste the number on Public Verify."
    >
      {error ? <p className="mb-3 text-sm text-bad">{error}</p> : null}
      {note ? <p className="text-sm text-note">{note}</p> : null}
      {items.length > 0 ? (
        <ul className="space-y-3">
          {items.map((item) => (
            <li
              key={item.certificateNumber}
              className="flex flex-col gap-3 border border-rule bg-paper px-3 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">{item.candidateName}</p>
                <p className="text-sm text-note">{item.courseName}</p>
                <p className="mt-1 break-all font-mono text-xs">{item.certificateNumber}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={btnPrimaryClass}
                  disabled={busyNo === item.certificateNumber}
                  onClick={() => void onDownload(item.certificateNumber)}
                >
                  <Download className="h-3.5 w-3.5" />
                  {busyNo === item.certificateNumber ? "Opening…" : "Open PDF"}
                </button>
                <Link
                  to={`/verify/${encodeURIComponent(item.certificateNumber)}`}
                  className={btnSecondaryClass}
                >
                  Verify
                </Link>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
