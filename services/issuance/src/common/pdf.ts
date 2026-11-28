import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { CERT_STORAGE_DIR, VERIFY_BASE_URL } from "./config.js";

export type RenderCertificateInput = {
  certificateNumber: string;
  candidateName: string;
  courseName: string;
  issuedAt: Date;
};

export async function ensureCertStorageDir(): Promise<string> {
  await mkdir(CERT_STORAGE_DIR, { recursive: true });
  return CERT_STORAGE_DIR;
}

export function courseShortCode(courseId: string, courseName: string): string {
  const fromName = courseName
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase()
    .slice(0, 6);
  if (fromName.length >= 2) return fromName;
  return courseId.replace(/-/g, "").slice(0, 6).toUpperCase();
}

export async function renderCertificatePdf(
  input: RenderCertificateInput,
): Promise<string> {
  await ensureCertStorageDir();
  const verifyUrl = `${VERIFY_BASE_URL}/verify/${input.certificateNumber}`;
  const qrPng = await QRCode.toBuffer(verifyUrl, { type: "png", width: 180 });
  const pdfPath = join(
    CERT_STORAGE_DIR,
    `${input.certificateNumber.replace(/[^A-Za-z0-9_-]/g, "_")}.pdf`,
  );
  await mkdir(dirname(pdfPath), { recursive: true });

  await new Promise<void>((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 });
    const stream = createWriteStream(pdfPath);
    doc.pipe(stream);

    doc.fontSize(22).text("SkillPass Certificate", { align: "center" });
    doc.moveDown();
    doc.fontSize(14).text(`Certificate No: ${input.certificateNumber}`);
    doc.text(`Candidate: ${input.candidateName}`);
    doc.text(`Course: ${input.courseName}`);
    doc.text(`Issued: ${input.issuedAt.toISOString()}`);
    doc.moveDown();
    doc.image(qrPng, { fit: [140, 140], align: "center" });
    doc.moveDown();
    doc.fontSize(10).text(verifyUrl, { align: "center" });
    doc.end();

    stream.on("finish", () => resolve());
    stream.on("error", reject);
    doc.on("error", reject);
  });

  return pdfPath;
}
