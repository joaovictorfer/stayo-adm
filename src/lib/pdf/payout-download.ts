import { checkPayoutExport } from "../c1-review-client";
import { assertPayoutSelectionComplete } from "../payout-review";
import type { ConsolidatedPdfInput } from "./payout-consolidated-pdf";
import officialLogo from "../../assets/stayo-logo-white.png.asset.json";
import bodyFont from "../../assets/payout-figtree.ttf.asset.json";
import headingFont from "../../assets/payout-outfit.ttf.asset.json";
import { generatePayoutPdf, type PayoutPdfInput, type PayoutPdfPalette } from "./payout-pdf";
import { appendPayoutReceipts } from "./payout-receipt-pdf";
import { loadDefaultPayoutSignature } from "./payout-signature";

/** Uses the light, print palette even when the administrative UI is in dark mode. */
export function printPalette(): PayoutPdfPalette {
  const probe = document.createElement("div");
  probe.className = "payout-pdf-palette";
  document.body.appendChild(probe);
  const css = getComputedStyle(probe);
  const canvas = document.createElement("canvas"); canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d");
  if (!ctx) { probe.remove(); throw new Error("Não foi possível preparar as cores do PDF."); }
  const result = {} as PayoutPdfPalette;
  for (const key of ["navy", "cobalt", "coral", "gold", "paper", "ink", "muted", "border", "soft", "onSolid", "success"] as const) {
    ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = css.getPropertyValue(`--pdf-${key}`).trim(); ctx.fillRect(0, 0, 1, 1);
    const pixel = ctx.getImageData(0, 0, 1, 1).data;
    result[key] = [(pixel[0] ?? 0) / 255, (pixel[1] ?? 0) / 255, (pixel[2] ?? 0) / 255];
  }
  probe.remove(); return result;
}
async function bytes(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Não foi possível carregar a identidade visual do PDF. Tente novamente.");
  return new Uint8Array(await response.arrayBuffer());
}
function reportTargets(
  implementationId: string,
  reservations: readonly { id?: string; central_reservation_id?: string | null }[],
) {
  return [
    { implementationId },
    ...reservations.map((row) => ({
      implementationId,
      reservationId: row.id,
      centralReservationId: row.central_reservation_id,
    })),
  ];
}

/** The database validates the ownership of these persisted references, including
 * expenses and transfers. A missing ID can never authorize an export. */
function reportReferences(
  project: string,
  code: string,
  report: Pick<PayoutPdfInput, "reservations" | "expenses" | "transfers">,
  receipts: { id: string }[] = [],
) {
  const keys = (rows: object[]) =>
    rows?.map((row) => ("id" in row && typeof row.id === "string" ? row.id : ""));
  return {
    project,
    code,
    reservations: keys(report.reservations),
    expenses: keys(report.expenses),
    transfers: keys(report.transfers),
    receipts: keys(receipts),
  };
}

export async function downloadPayoutPdf(
  implementationId: string,
  input: Omit<PayoutPdfInput, "palette" | "assets">,
  coverUrl?: string | null,
  receipts: { id: string; name: string; mime: string; url: string }[] = [],
) {
  const targets = reportTargets(implementationId, input.reservations);
  await checkPayoutExport(targets, [
    reportReferences(implementationId, input.propertyCode, input, receipts),
  ]);
  const [logo, body, heading, signature] = await Promise.all([bytes(officialLogo.url), bytes(bodyFont.url), bytes(headingFont.url), loadDefaultPayoutSignature()]);
  let cover: Uint8Array | undefined;
  if (coverUrl) {
    try {
      const bitmap = await createImageBitmap(new Blob([await bytes(coverUrl)]));
      const canvas = document.createElement("canvas"); canvas.width = bitmap.width; canvas.height = bitmap.height;
      const context = canvas.getContext("2d");
      if (context) {
        context.drawImage(bitmap, 0, 0); bitmap.close();
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
        if (blob) cover = new Uint8Array(await blob.arrayBuffer());
      }
    } catch { /* An unavailable real cover is omitted, never replaced by another property's photo. */ }
  }
  const palette = printPalette();
  const report = await generatePayoutPdf({ ...input, signature, palette, assets: { logo, bodyFont: body, headingFont: heading, ...(cover ? { cover } : {}) } });
  const attachments = await Promise.all(receipts.map(async receipt=>({ ...receipt, bytes:await bytes(receipt.url) })));
  const pdf = attachments.length ? await appendPayoutReceipts(report, attachments, palette.navy) : report;
  await checkPayoutExport(targets, [
    reportReferences(implementationId, input.propertyCode, input, receipts),
  ]);
  const url = URL.createObjectURL(new Blob([new Uint8Array(pdf)], { type: "application/pdf" }));
  const anchor = document.createElement("a"); anchor.href = url;
  anchor.download = `STAYO-Repasse-${input.property.replace(/[^\p{L}\p{N}]+/gu, "-")}-${input.competence}.pdf`;
  anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
export async function downloadAnnualPayoutPdf(
  implementationId: string,
  input: Omit<import("./payout-annual-pdf").AnnualPdfInput, "palette" | "assets">,
) {
  const targets = reportTargets(implementationId, input.reservations);
  await checkPayoutExport(targets, [reportReferences(implementationId, input.propertyCode, input)]);
  const { generateAnnualPayoutPdf } = await import("./payout-annual-pdf");
  const [logo, body, heading, signature] = await Promise.all([bytes(officialLogo.url), bytes(bodyFont.url), bytes(headingFont.url), loadDefaultPayoutSignature()]);
  const pdf = await generateAnnualPayoutPdf({ ...input, signature, palette: printPalette(), assets: { logo, bodyFont: body, headingFont: heading } });
  await checkPayoutExport(targets, [reportReferences(implementationId, input.propertyCode, input)]);
  const url = URL.createObjectURL(new Blob([new Uint8Array(pdf)], { type: "application/pdf" }));
  const anchor = document.createElement("a"); anchor.href = url;
  anchor.download = `Informe-anual-${input.year}-${input.property.replace(/[^\p{L}\p{N}]+/gu, "-")}.pdf`;
  anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
type ReportBatch = Pick<ConsolidatedPdfInput, "properties" | "edits">;

/** Preparar o lote completo antes do primeiro download. Revalidar todas as fichas
 * após carregar fontes, assinatura e renderizar os PDFs, inclusive na opção separada. */
export async function downloadConsolidatedPayoutPdfs(
  ids: readonly string[],
  competence: string,
  batches: ReportBatch[],
  format: "unified" | "separate",
) {
  const sections = batches.flatMap((batch) => batch.properties);
  assertPayoutSelectionComplete(ids, sections);
  const targets = sections.flatMap((property) => reportTargets(property.id, property.reservations));
  await checkPayoutExport(
    targets,
    sections.map((property) => reportReferences(property.id, property.code, property)),
  );
  const { generateConsolidatedPayoutPdf } = await import("./payout-consolidated-pdf");
  const [logo, body, heading, signature] = await Promise.all([bytes(officialLogo.url), bytes(bodyFont.url), bytes(headingFont.url), loadDefaultPayoutSignature()]);
  const palette = printPalette();
  const prepared: { fileLabel: string; pdf: Uint8Array }[] = [];
  for (const batch of batches) {
    const pdf = await generateConsolidatedPayoutPdf({
      ...batch,
      competence,
      signature,
      palette,
      assets: { logo, bodyFont: body, headingFont: heading },
    });
    prepared.push({
      fileLabel: format === "separate" ? (batch.properties[0]?.name ?? "imovel") : "consolidado",
      pdf,
    });
  }
  await checkPayoutExport(
    targets,
    sections.map((property) => reportReferences(property.id, property.code, property)),
  );
  for (const { fileLabel, pdf } of prepared) {
    const url = URL.createObjectURL(new Blob([new Uint8Array(pdf)], { type: "application/pdf" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `STAYO-Repasse-${fileLabel.replace(/[^\p{L}\p{N}]+/gu, "-")}-${competence}.pdf`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}
