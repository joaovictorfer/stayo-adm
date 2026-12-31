import officialLogo from "../../assets/stayo-logo-white.png.asset.json";
import bodyFont from "../../assets/payout-figtree.ttf.asset.json";
import headingFont from "../../assets/payout-outfit.ttf.asset.json";
import { generatePayoutPdf, type PayoutPdfInput, type PayoutPdfPalette } from "./payout-pdf";
import type { ExpenseAttachment } from "./payout-monthly-data";
import { appendExpenseReceipts, appendPayoutReceipts } from "./payout-receipt-pdf";
import { loadDefaultPayoutSignature } from "./payout-signature";

/** Uses the light, print palette even when the administrative UI is in dark mode. */
export function printPalette(): PayoutPdfPalette {
  const probe = document.createElement("div");
  probe.className = "payout-pdf-palette";
  document.body.appendChild(probe);
  const css = getComputedStyle(probe);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    probe.remove();
    throw new Error("Não foi possível preparar as cores do PDF.");
  }
  const result = {} as PayoutPdfPalette;
  for (const key of [
    "navy",
    "cobalt",
    "coral",
    "gold",
    "paper",
    "ink",
    "muted",
    "border",
    "soft",
    "onSolid",
    "success",
  ] as const) {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = css.getPropertyValue(`--pdf-${key}`).trim();
    ctx.fillRect(0, 0, 1, 1);
    const pixel = ctx.getImageData(0, 0, 1, 1).data;
    result[key] = [(pixel[0] ?? 0) / 255, (pixel[1] ?? 0) / 255, (pixel[2] ?? 0) / 255];
  }
  probe.remove();
  return result;
}
async function bytes(url: string) {
  const response = await fetch(url);
  if (!response.ok)
    throw new Error("Não foi possível carregar a identidade visual do PDF. Tente novamente.");
  return new Uint8Array(await response.arrayBuffer());
}
// A capa autorizada é privada. Só os pixels da miniatura entram no PDF.
async function monthlyCover(url?: string | null) {
  if (!url) return;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return;
    const image = await createImageBitmap(await res.blob());
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 420;
      canvas.height = 304;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const scale = Math.max(canvas.width / image.width, canvas.height / image.height);
      const w = image.width * scale,
        h = image.height * scale;
      ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
      const jpeg = await new Promise<Blob | null>((done) =>
        canvas.toBlob(done, "image/jpeg", 0.87),
      );
      return jpeg ? new Uint8Array(await jpeg.arrayBuffer()) : undefined;
    } finally {
      image.close();
    }
  } catch {
    // Uma capa ausente ou expirada não impede o fechamento. Não substituir por outra foto.
    return;
  }
}
export async function downloadPayoutPdf(
  input: Omit<PayoutPdfInput, "palette" | "assets">,
  coverUrl?: string | null,
  receipts: { name: string; mime: string; url: string }[] = [],
  expenseReceipts: ExpenseAttachment[] = [],
) {
  const [logo, body, heading, signature, cover] = await Promise.all([
    bytes(officialLogo.url),
    bytes(bodyFont.url),
    bytes(headingFont.url),
    loadDefaultPayoutSignature(),
    monthlyCover(coverUrl),
  ]);
  const palette = printPalette();
  const report = await generatePayoutPdf({
    ...input,
    expenseReceiptIds: expenseReceipts.map((r) => r.expenseId),
    signature,
    palette,
    assets: { logo, bodyFont: body, headingFont: heading, ...(cover && { cover }) },
  });
  const withExpenses = await appendExpenseReceipts(report, expenseReceipts, palette.navy);
  const attachments = await Promise.all(
    receipts.map(async (receipt) => ({ ...receipt, bytes: await bytes(receipt.url) })),
  );
  const pdf = attachments.length
    ? await appendPayoutReceipts(withExpenses, attachments, palette.navy)
    : withExpenses;
  const url = URL.createObjectURL(new Blob([new Uint8Array(pdf)], { type: "application/pdf" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `STAYO-Repasse-${receipts.length ? "INTERNO-" : ""}${input.property.replace(/[^\p{L}\p{N}]+/gu, "-")}-${input.competence}.pdf`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
export async function downloadAnnualPayoutPdf(
  input: Omit<import("./payout-annual-pdf").AnnualPdfInput, "palette" | "assets">,
) {
  const { generateAnnualPayoutPdf } = await import("./payout-annual-pdf");
  const [logo, body, heading, signature] = await Promise.all([
    bytes(officialLogo.url),
    bytes(bodyFont.url),
    bytes(headingFont.url),
    loadDefaultPayoutSignature(),
  ]);
  const pdf = await generateAnnualPayoutPdf({
    ...input,
    signature,
    palette: printPalette(),
    assets: { logo, bodyFont: body, headingFont: heading },
  });
  const url = URL.createObjectURL(new Blob([new Uint8Array(pdf)], { type: "application/pdf" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `Informe-anual-${input.year}-${input.property.replace(/[^\p{L}\p{N}]+/gu, "-")}.pdf`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
export async function downloadConsolidatedPayoutPdf(
  input: Omit<
    import("./payout-consolidated-pdf").ConsolidatedPdfInput,
    "palette" | "assets" | "signature"
  >,
  fileLabel = "consolidado",
) {
  const { generateConsolidatedPayoutPdf } = await import("./payout-consolidated-pdf");
  const [logo, body, heading, signature] = await Promise.all([
    bytes(officialLogo.url),
    bytes(bodyFont.url),
    bytes(headingFont.url),
    loadDefaultPayoutSignature(),
  ]);
  const pdf = await generateConsolidatedPayoutPdf({
    ...input,
    signature,
    palette: printPalette(),
    assets: { logo, bodyFont: body, headingFont: heading },
  });
  const url = URL.createObjectURL(new Blob([new Uint8Array(pdf)], { type: "application/pdf" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `STAYO-Repasse-${fileLabel.replace(/[^\p{L}\p{N}]+/gu, "-")}-${input.competence}.pdf`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
