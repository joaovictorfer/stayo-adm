import {
  reportMonth,
  paymentLabel,
  expenseDetails,
  byDate,
  type OwnerSection,
  type MonthlyExpense,
  type ExpenseAttachment,
} from "./payout-monthly-data";
import { renderMonthlyReport } from "./payout-monthly-render";
import { appendExpenseReceipts } from "./payout-receipt-pdf";
import logoAsset from "../../assets/stayo-logo-white.png.asset.json";
import bodyAsset from "../../assets/payout-figtree.ttf.asset.json";
import headingAsset from "../../assets/payout-outfit.ttf.asset.json";
import { reportSchema, type ClosedReport } from "../payout-month-document";
import type { PayoutPdfPalette, PayoutPdfTransfer } from "./payout-pdf";
import { loadDefaultPayoutSignature, type PayoutSignature } from "./payout-signature";

type Assets = {
  logo: Uint8Array;
  signature: Pick<PayoutSignature, "bytes" | "mime">;
  body?: Uint8Array;
  heading?: Uint8Array;
  cover?: Uint8Array;
};

const channels = new Map([
  ["airbnb", "Airbnb"],
  ["booking", "Booking"],
  ["decolar", "Decolar"],
  ["direta", "Direta"],
  ["outro", "Outro"],
  ["extension", "Prorrogação"],
  ["extra", "Adicional"],
  ["cancellation", "Cancelamento"],
  ["no_show", "Não comparecimento"],
]);
type Ledger = {
  expenses: MonthlyExpense[];
  transfers: PayoutPdfTransfer[];
};
export type ClosedPdfDetails = {
  historical: boolean;
  ledger: Ledger;
  ownerName: string | null;
  receipts: ExpenseAttachment[];
};
function totals(report: ClosedReport) {
  const invalid = new Error(
    "O demonstrativo não confere com a versão salva. Recarregue o fechamento.",
  );
  if (
    !report.property.trim() ||
    (!report.preliminary && report.version < 1) ||
    report.expenses < 0 ||
    report.transfers < 0
  )
    throw invalid;
  const sums = { net: 0, fee: 0, share: 0, received: 0 };
  for (const line of report.lines) {
    if (
      !line.arrival.startsWith(report.month) ||
      line.received > line.share ||
      line.net !== line.fee + line.share ||
      line.departure < line.arrival
    )
      throw invalid;
    sums.net += line.net;
    sums.fee += line.fee;
    sums.share += line.share;
    sums.received += line.received;
  }
  if (
    !Object.values(sums).every(Number.isSafeInteger) ||
    sums.share - sums.received - report.transfers - report.expenses !== report.balance
  )
    throw invalid;
  return sums;
}

/** Reimpressão usa somente as linhas da versão. A via do mês pode receber,
 * em separado, as baixas validadas pelo servidor depois do fechamento. */
export async function generateClosedReportPdf(
  input: ClosedReport,
  palette: PayoutPdfPalette,
  assets: Assets,
  details?: ClosedPdfDetails,
) {
  const report = reportSchema.parse(input);
  const sum = totals(report);
  const effective = details?.ledger;
  const history = details?.historical ?? false;
  const attachments = history ? [] : (details?.receipts ?? []);
  const expenseRows = expenseDetails(
    effective?.expenses ?? [],
    report.month,
    attachments.map((r) => r.expenseId),
  );
  const transferRows = (effective?.transfers ?? [])
    .filter((t) => t.competence === report.month && t.amount_cents > 0)
    .map((t) => ({ date: t.paid_on, amount: t.amount_cents, label: paymentLabel(t.method) }))
    .sort(byDate);
  const paid = effective ? transferRows.reduce((n, t) => n + t.amount, 0) : report.transfers;
  if (
    effective &&
    (!Number.isSafeInteger(paid) ||
      paid < report.transfers ||
      (history && paid !== report.transfers) ||
      expenseRows.reduce((n, r) => n + r.amount, 0) !== report.expenses)
  )
    throw new Error("Os lançamentos não conferem com o fechamento.");
  const pct = report.lines[0]?.pct;
  const section: OwnerSection = {
    partial: !!report.preliminary,
    historical: history,
    unavailable: 0,
    scenario: false,
    rate: report.lines.every((l) => l.pct === pct) ? (pct ?? null) : null,
    platform: sum.received,
    net: sum.net,
    owner: sum.share,
    stayo: sum.fee,
    expenses: report.expenses,
    expenseRows,
    transferRows,
    paid,
    balance: report.balance - (paid - report.transfers),
    rows: report.lines.map((l) => {
      const item = ["extension", "extra", "cancellation", "no_show"].includes(l.channel);
      const dates = (iso: string) => iso.slice(5).split("-").reverse().join("/");
      const nights = (Date.parse(l.departure) - Date.parse(l.arrival)) / 86400000;
      const channel = channels.get(l.channel) ?? "Outro";
      return {
        label: channel,
        channel: item ? "Outro" : channel,
        item,
        code: /^RSV-\d{1,12}$/.test(l.code) ? l.code : "",
        date: l.arrival,
        stay: dates(l.arrival) + (l.arrival === l.departure ? "" : " a " + dates(l.departure)),
        nights: item ? 0 : nights > 0 ? nights : null,
        note: "",
        documentLabel: "—",
        pct: l.pct,
        net: l.net,
        owner: l.share,
        stayo: l.fee,
        automatic: false,
        received: l.received,
        differs: false,
      };
    }),
  };
  const issued = new Date(report.closedAt).toLocaleDateString("pt-BR", {
    timeZone: "America/Sao_Paulo",
  });
  const preview = report.version === 0;
  const branding = {
    palette,
    signature: assets.signature,
    ...(preview ? { previewLabel: "PRÉVIA" } : {}),
    ...(assets.body && assets.heading
      ? {
          assets: {
            bodyFont: assets.body,
            headingFont: assets.heading,
            logo: assets.logo,
            ...(assets.cover ? { cover: assets.cover } : {}),
          },
        }
      : {}),
  };
  const pdf = await renderMonthlyReport(branding, {
    property: report.property,
    period: reportMonth(report.month),
    owner: history ? null : details?.ownerName,
    version: preview ? "" : "Versão " + report.version,
    closed: (preview ? "Emitida em " : "Fechamento em ") + issued,
    hideBalance: !!report.preliminary,
    section,
  });
  return appendExpenseReceipts(pdf, attachments, palette.navy);
}

async function bytes(url: string) {
  const response = await fetch(url);
  if (!response.ok)
    throw new Error("Não foi possível carregar os elementos do PDF. Tente novamente.");
  return new Uint8Array(await response.arrayBuffer());
}

async function coverJpeg(url: string) {
  const photo = await createImageBitmap(new Blob([await bytes(url)]));
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 408;
    canvas.height = 256;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const scale = Math.max(canvas.width / photo.width, canvas.height / photo.height);
    const w = photo.width * scale,
      h = photo.height * scale;
    ctx.drawImage(photo, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.88),
    );
    return blob ? new Uint8Array(await blob.arrayBuffer()) : undefined;
  } finally {
    photo.close();
  }
}

export async function downloadClosedReport(
  report: ClosedReport,
  coverUrl?: string | null,
  details?: ClosedPdfDetails,
): Promise<void> {
  const [{ printPalette }, logo, body, heading, signature, cover] = await Promise.all([
    import("./payout-download"),
    bytes(logoAsset.url),
    bytes(bodyAsset.url),
    bytes(headingAsset.url),
    loadDefaultPayoutSignature(),
    coverUrl ? coverJpeg(coverUrl).catch(() => undefined) : undefined,
  ]);
  const pdf = await generateClosedReportPdf(
    report,
    printPalette(),
    {
      logo,
      body,
      heading,
      signature,
      ...(cover ? { cover } : {}),
    },
    details,
  );
  const url = URL.createObjectURL(new Blob([new Uint8Array(pdf)], { type: "application/pdf" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  const suffix = report.preliminary ? "previa" : "v" + report.version;
  anchor.download =
    "STAYO-Repasse-" +
    report.property.replace(/[^\p{L}\p{N}]+/gu, "-") +
    "-" +
    report.month +
    "-" +
    suffix +
    ".pdf";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
