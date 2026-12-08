import { jsPDF } from "jspdf";
import { translate, type Locale } from "../i18n/I18nProvider.js";

export interface EmergencyKitPdfInput {
  email: string;
  recoveryKey: string;
  createdAt?: Date | string;
  locale?: Locale;
}

export function buildEmergencyKitPdfDoc(input: EmergencyKitPdfInput): jsPDF {
  const locale = input.locale ?? "en";
  const createdDate =
    input.createdAt instanceof Date
      ? input.createdAt
      : input.createdAt
        ? new Date(input.createdAt)
        : new Date();

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  // Header band
  doc.setFillColor(9, 9, 11);
  doc.rect(0, 0, 210, 38, "F");

  doc.setTextColor(16, 185, 129);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.text(translate(locale, "emergencyKit.pdfTitle"), 18, 19);

  doc.setTextColor(212, 212, 216);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text(translate(locale, "emergencyKit.pdfSubtitle"), 18, 28);

  // Account details
  doc.setTextColor(24, 24, 27);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text(translate(locale, "emergencyKit.emailLabel"), 18, 54);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(12);
  doc.text(input.email, 18, 61);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text(translate(locale, "emergencyKit.createdAtLabel"), 18, 74);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(12);
  doc.text(createdDate.toISOString(), 18, 81);

  // Recovery Key box
  doc.setDrawColor(16, 185, 129);
  doc.setLineWidth(0.7);
  doc.setFillColor(244, 244, 245);
  doc.roundedRect(18, 94, 174, 34, 3, 3, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(5, 150, 105);
  doc.text(translate(locale, "emergencyKit.recoveryKeyLabel").toUpperCase(), 24, 104);

  doc.setFont("courier", "bold");
  doc.setFontSize(14);
  doc.setTextColor(9, 9, 11);
  doc.text(input.recoveryKey, 24, 117);

  // Security instructions
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(24, 24, 27);
  doc.text(translate(locale, "emergencyKit.pdfInstructionsTitle"), 18, 146);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(63, 63, 70);
  const instructions = [
    translate(locale, "emergencyKit.pdfInstruction1"),
    translate(locale, "emergencyKit.pdfInstruction2"),
    translate(locale, "emergencyKit.pdfInstruction3"),
    translate(locale, "emergencyKit.pdfInstruction4"),
  ];

  let y = 156;
  for (const line of instructions) {
    const wrapped = doc.splitTextToSize(line, 174) as string[];
    doc.text(wrapped, 18, y);
    y += wrapped.length * 6 + 3;
  }

  return doc;
}

export function downloadEmergencyKitPdf(input: EmergencyKitPdfInput): void {
  const doc = buildEmergencyKitPdfDoc(input);
  const safeEmail = input.email.replace(/[^a-zA-Z0-9._-]/g, "_");
  doc.save(`VaultKey-Emergency-Kit-${safeEmail}.pdf`);
}
