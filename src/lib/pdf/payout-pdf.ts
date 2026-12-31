import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import {
  closingReceivedCents,
  isClosingItem,
  countStays,
  computeStatement,
  competenceOf,
  isPayoutUnavailable,
  isStatementExcluded,
  reservationAdminPercent,
  reservationSplit,
  type StatementReservation,
  type StatementExpense,
  type StatementTransfer,
} from "../payout-statement";
import { hasCurrentFinanceContract } from "../finance-contract-version";
import {
  payoutPendingLabel,
  payoutDisplayRate,
  payoutRateLabel,
  payoutHasUnresolvedFlow,
} from "../payout-presentation";
import { reviewMonth, reviewSplit } from "../payout-review";
import { hasPendingIdentity } from "../payout-identity";
import type { PayoutSignature } from "./payout-signature";

export interface PayoutPdfReservation extends StatementReservation {
  reservation_code: string | null;
  channel: string;
  guest_name: string;
  guest_cpf: string | null;
  guest_document?: string | null;
  checkout_date: string;
}
export interface PayoutPdfExpense extends StatementExpense {
  description: string;
  category: string;
}
export interface PayoutPdfTransfer extends StatementTransfer {
  paid_on: string;
  method: string;
}
export type PayoutPdfPalette = Record<
  "navy" | "cobalt" | "coral" | "gold" | "paper" | "ink" | "muted" | "border" | "soft" | "onSolid",
  [number, number, number]
> & { success?: [number, number, number] };
export interface PayoutPdfInput {
  property: string;
  propertyCode: string;
  ownerName?: string | null;
  competence: string;
  adminFeePercent: number | null;
  reservations: PayoutPdfReservation[];
  expenses: PayoutPdfExpense[];
  transfers: PayoutPdfTransfer[];
  palette: PayoutPdfPalette;
  issuedAt?: Date;
  signature?: PayoutSignature;
  previewLabel?: string;
  assets?: { logo: Uint8Array; bodyFont: Uint8Array; headingFont: Uint8Array; cover?: Uint8Array };
}
const money = (c: number) =>
  (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const date = (s: string) => s.slice(0, 10).split("-").reverse().join("/");
const channels: Record<string, string> = {
  airbnb: "Airbnb",
  booking: "Booking",
  decolar: "Decolar",
  direta: "Reserva direta",
  outro: "Outro",
};
const categories: Record<string, string> = {
  manutencao: "Manutenção",
  lavanderia: "Lavanderia",
  compras: "Compras / enxoval",
  limpeza: "Limpeza",
  taxas: "Taxas",
  implantacao: "Taxa de implantação",
  outro: "Outro",
};
// Airbnb mark from Simple Icons (CC0), kept vector-sharp in the local PDF.
export const airbnbPath =
  "M12.001 18.275c-1.353-1.697-2.148-3.184-2.413-4.457-.263-1.027-.16-1.848.291-2.465.477-.71 1.188-1.056 2.121-1.056s1.643.345 2.12 1.063c.446.61.558 1.432.286 2.465-.291 1.298-1.085 2.785-2.412 4.458zm9.601 1.14c-.185 1.246-1.034 2.28-2.2 2.783-2.253.98-4.483-.583-6.392-2.704 3.157-3.951 3.74-7.028 2.385-9.018-.795-1.14-1.933-1.695-3.394-1.695-2.944 0-4.563 2.49-3.927 5.382.37 1.565 1.352 3.343 2.917 5.332-.98 1.085-1.91 1.856-2.732 2.333-.636.344-1.245.558-1.828.609-2.679.399-4.778-2.2-3.825-4.88.132-.345.395-.98.845-1.961l.025-.053c1.464-3.178 3.242-6.79 5.285-10.795l.053-.132.58-1.116c.45-.822.635-1.19 1.351-1.643.346-.21.77-.315 1.246-.315.954 0 1.698.558 2.016 1.007.158.239.345.557.582.953l.558 1.089.08.159c2.041 4.004 3.821 7.608 5.279 10.794l.026.025.533 1.22.318.764c.243.613.294 1.222.213 1.858zm1.22-2.39c-.186-.583-.505-1.271-.9-2.094v-.03c-1.889-4.006-3.642-7.608-5.307-10.844l-.111-.163C15.317 1.461 14.468 0 12.001 0c-2.44 0-3.476 1.695-4.535 3.898l-.081.16c-1.669 3.236-3.421 6.843-5.303 10.847v.053l-.559 1.22c-.21.504-.317.768-.345.847C-.172 20.74 2.611 24 5.98 24c.027 0 .132 0 .265-.027h.372c1.75-.213 3.554-1.325 5.384-3.317 1.829 1.989 3.635 3.104 5.382 3.317h.372c.133.027.239.027.265.027 3.37.003 6.152-3.261 4.802-6.975z";

/** Full CPF is only used in the locally downloaded administrative document. */
/** Declarações da empresa no encerramento; a do Airbnb só quando há repasse direto pela plataforma. */
export function payoutDeclarations(opts: { hasAirbnbDirect: boolean; partial: boolean }) {
  return [
    opts.hasAirbnbDirect
      ? "Nos repasses diretos do Airbnb, o valor confirmado na conta do proprietário já está considerado no saldo. A divisão contratual, por si só, não comprova o pagamento."
      : "",
    "A STAYO Gramado declara que as informações deste demonstrativo correspondem às reservas registradas no período, com competência pela data de entrada (check-in).",
    "O valor líquido das reservas considera somente a hospedagem, com taxas e deduções excluídas uma única vez. As partes STAYO e proprietário são calculadas por reserva e não comprovam recebimento.",
    opts.partial
      ? "Documento parcial: há registros pendentes de conciliação listados acima; os valores não representam fechamento definitivo."
      : "",
  ].filter(Boolean);
}
export function payoutPdfCpf(value: string | null, foreignDocument?: string | null) {
  const digits = value?.replace(/\D/g, "") ?? "";
  if (digits.length === 11) return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  return foreignDocument ? `Doc. estrangeiro ${foreignDocument}` : "Não informado";
}
/** A retained document is not proof of the current titular while identity is pending. */
export function payoutRowLabel(row: PayoutPdfReservation) {
  return [row.guest_name, row.closing_note].filter(Boolean).join(" · ");
}
export function payoutPdfDocument(row: PayoutPdfReservation) {
  if (isClosingItem(row)) return "—";
  return hasPendingIdentity(row)
    ? "Identidade pendente"
    : payoutPdfCpf(row.guest_cpf, row.guest_document);
}
export function payoutPdfAmount(r: PayoutPdfReservation, key: string, cents: number) {
  return r.missing_amounts?.includes(key) ? "Não informado" : money(cents);
}
export function payoutPdfReadiness(
  input: Pick<PayoutPdfInput, "reservations" | "competence" | "adminFeePercent">,
) {
  return input.reservations
    .filter((r) => competenceOf(r.checkin_date) === input.competence)
    .every(
      (r) =>
        !isPayoutUnavailable(r) &&
        (isStatementExcluded(r) ||
          (closingReceivedCents(r, input.adminFeePercent) !== null &&
            reservationAdminPercent(r, input.adminFeePercent) !== null &&
            (r.missing_amounts?.length ?? 0) === 0 &&
            (!r.central_reservation_id || hasCurrentFinanceContract(r)))),
    );
}
/** Divisão contratual por reserva: base = diárias líquidas (bruto − limpeza − taxa do canal). */
export function payoutPdfSplit(r: PayoutPdfReservation, adminFeePercent: number | null) {
  const { base, stayo, owner, pct } = reservationSplit(r, adminFeePercent);
  return { base, stayo, owner, pct };
}

/** Mesma legenda nos três relatórios. A coluna do proprietário continua sendo contratual. */
export function payoutReceiptLabel(r: PayoutPdfReservation, percent: number | null) {
  const outside = closingReceivedCents(r, percent);
  if (outside === null) return "Recebimento direto a conferir. Saldo da reserva em apuração.";
  if (!outside) return "";
  const { owner } = reservationSplit(r, percent);
  return (
    "Já recebido pelo proprietário via plataforma " +
    money(outside) +
    " · Saldo da reserva pela STAYO " +
    money((owner ?? 0) - outside)
  );
}

/** Presentation totals reuse the selected statement; receipts are never inferred from a contractual split. */
export function payoutPdfBalance(
  input: Pick<
    PayoutPdfInput,
    "competence" | "adminFeePercent" | "reservations" | "expenses" | "transfers"
  >,
) {
  const rows = input.reservations.filter(
    (r) => competenceOf(r.checkin_date) === input.competence && !isStatementExcluded(r),
  );
  const statement = computeStatement(
    input.competence,
    input.adminFeePercent,
    input.reservations,
    input.expenses,
    input.transfers,
  );
  const direct = rows.filter((r) => r.payout_flow === "platform_auto");
  const receipts = rows.filter(
    (r) => r.payout_flow === "platform_auto" || (r.closing_received_cents ?? 0) > 0,
  );
  const received = (reservations: PayoutPdfReservation[]) =>
    statement.invalidReceiptCount > 0 ||
    payoutHasUnresolvedFlow(rows) ||
    reservations.some(
      (r) =>
        r.missing_amounts?.includes("owner_direct") ||
        r.missing_amounts?.includes("payout_pending"),
    )
      ? null
      : reservations.reduce(
          (sum, r) =>
            sum +
            (r.payout_flow === "platform_auto"
              ? r.owner_direct_cents
              : (closingReceivedCents(r, input.adminFeePercent) ?? 0)),
          0,
        );
  const directReceived = received(direct);
  return {
    reservationCount: countStays(rows),
    totalReservations: rows.reduce(
      (sum, r) => sum + payoutPdfSplit(r, input.adminFeePercent).base,
      0,
    ),
    airbnbReceived: received(receipts.filter((r) => r.channel === "airbnb")),
    autoConfirmed: directReceived,
    totalReceived:
      directReceived === null
        ? null
        : directReceived + statement.receivedOutside + statement.transferred,
    closingAmount: statement.ownerShare - statement.receivedOutside - statement.expenseTotal,
    // Automatic flows are settled outside STAYO; use documented receipts, not an estimated contractual entitlement.
    totalOwner:
      directReceived === null || statement.missingFeeCount || statement.unavailableCount
        ? null
        : statement.ownerShare + directReceived,
    otherDirectReceived: received(receipts.filter((r) => r.channel !== "airbnb")),
    hasOtherDirect: receipts.some((r) => r.channel !== "airbnb"),
    statement,
  };
}

/** Browser-safe renderer: no database, public link, upload or financial writes. */
export async function generatePayoutPdf(input: PayoutPdfInput): Promise<Uint8Array> {
  // Com pendências o documento é emitido como PARCIAL e lista os registros; nunca é apresentado como definitivo.
  const partial = !payoutPdfReadiness(input) || !payoutPdfBalance(input).statement.isFinalBalance;
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const body = await doc.embedFont(input.assets?.bodyFont ?? StandardFonts.Helvetica, {
    subset: true,
  });
  const heading = await doc.embedFont(input.assets?.headingFont ?? StandardFonts.HelveticaBold, {
    subset: true,
  });
  const logo = input.assets ? await doc.embedPng(input.assets.logo) : undefined;
  const coverBytes = input.assets?.cover;
  const cover = coverBytes
    ? coverBytes[0] === 0x89
      ? await doc.embedPng(coverBytes)
      : await doc.embedJpg(coverBytes)
    : undefined;
  const signature = input.signature
    ? input.signature.mime === "image/png"
      ? await doc.embedPng(input.signature.bytes)
      : await doc.embedJpg(input.signature.bytes)
    : undefined;
  const colors = Object.fromEntries(
    Object.entries(input.palette).map(([k, v]) => [k, rgb(...v)]),
  ) as Record<keyof PayoutPdfPalette, ReturnType<typeof rgb>>;
  const issued = input.issuedAt ?? new Date();
  const monthLabel = new Date(`${input.competence}-01T12:00:00Z`).toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const rows = input.reservations.filter(
    (r) => competenceOf(r.checkin_date) === input.competence && !isStatementExcluded(r),
  );
  const expenses = input.expenses.filter((e) => competenceOf(e.occurred_on) === input.competence);
  const transfers = input.transfers.filter((t) => t.competence === input.competence);
  const balance = payoutPdfBalance(input);
  const s = balance.statement;
  const amounts = reviewMonth(rows, input.adminFeePercent);
  const flowPending = amounts.unavailable || s.unavailableCount > 0 || s.invalidReceiptCount > 0;
  const displayRate = payoutDisplayRate(rows, input.adminFeePercent);
  const W = 595.28,
    H = 841.89,
    M = 27,
    CW = W - M * 2;
  let page: PDFPage = doc.addPage([W, H]);
  let y = 0;
  const wrap = (value: string, size: number, font: PDFFont, maxWidth: number) => {
    // Wrap instead of shrinking financial text or clipping long names.
    const words = value.split(/\s+/);
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= maxWidth) {
        line = next;
        continue;
      }
      if (line) {
        lines.push(line);
        line = "";
      }
      if (font.widthOfTextAtSize(word, size) > maxWidth) {
        let part = "";
        for (const char of word) {
          if (part && font.widthOfTextAtSize(part + char, size) > maxWidth) {
            lines.push(part);
            part = "";
          }
          part += char;
        }
        line = part;
      } else line = word;
    }
    if (line) lines.push(line);
    return lines;
  };
  const text = (
    value: string,
    x: number,
    top: number,
    size = 10,
    font: PDFFont = body,
    color = colors.ink,
    maxWidth = CW,
  ) => {
    const lines = wrap(value, size, font, maxWidth);
    lines.forEach((l, i) =>
      page.drawText(l, { x, y: H - top - size - i * (size + 4), size, font, color }),
    );
    return lines.length * (size + 4);
  };
  const right = (value: string, top: number, size = 10, font = body, color = colors.ink) =>
    text(value, W - M - font.widthOfTextAtSize(value, size), top, size, font, color);
  const rect = (
    x: number,
    top: number,
    width: number,
    height: number,
    color: ReturnType<typeof rgb>,
  ) => page.drawRectangle({ x, y: H - top - height, width, height, color });
  const airbnbIcon = (x: number, top: number, size = 13) =>
    page.drawSvgPath(airbnbPath, { x, y: H - top, scale: size / 24, color: colors.coral });
  const rounded = (
    x: number,
    top: number,
    width: number,
    height: number,
    color: ReturnType<typeof rgb>,
    radius = 5,
    elevated = false,
  ) => {
    const r = Math.min(radius, width / 2, height / 2),
      k = r * 0.55228475;
    const path = `M ${r} 0 L ${width - r} 0 C ${width - r + k} 0 ${width} ${r - k} ${width} ${r} L ${width} ${height - r} C ${width} ${height - r + k} ${width - r + k} ${height} ${width - r} ${height} L ${r} ${height} C ${r - k} ${height} 0 ${height - r + k} 0 ${height - r} L 0 ${r} C 0 ${r - k} ${r - k} 0 ${r} 0 Z`;
    if (elevated) page.drawSvgPath(path, { x, y: H - top - 3, color: colors.navy, opacity: 0.09 });
    page.drawSvgPath(path, { x, y: H - top, color });
  };
  const header = (first: boolean) => {
    // Title is the document's identity; property and month already appear below.
    const headerHeight = 58;
    rect(0, 0, W, headerHeight, colors.navy);
    if (logo) {
      const d = logo.scaleToFit(52, 38);
      page.drawImage(logo, {
        x: M,
        y: H - headerHeight / 2 - d.height / 2,
        width: d.width,
        height: d.height,
      });
    }
    text(
      partial ? "RELATÓRIO DE REPASSE · PARCIAL" : "RELATÓRIO DE REPASSE",
      M + 88,
      17,
      15,
      heading,
      colors.onSolid,
      CW - 100,
    );
    rect(M + 88, 38, 44, 2, colors.gold);
    y = headerHeight + 14;
    if (first) {
      const dimensions = cover?.scaleToFit(112, 84);
      if (cover && dimensions)
        page.drawImage(cover, {
          x: W - M - dimensions.width,
          y: H - y - dimensions.height,
          width: dimensions.width,
          height: dimensions.height,
        });
      const identityWidth = dimensions ? CW - 130 : CW;
      text(
        `${input.property} · ${input.propertyCode}`,
        M,
        y + 8,
        17,
        heading,
        colors.navy,
        identityWidth,
      );
      text(
        `Proprietário: ${input.ownerName || "Não informado"}`,
        M,
        y + 34,
        10,
        heading,
        colors.navy,
        identityWidth,
      );
      text(
        `Período de apuração: ${monthLabel} · competência pela data de check-in`,
        M,
        y + 52,
        10,
        body,
        colors.muted,
        identityWidth,
      );
      y += Math.max(74, dimensions?.height ?? 0) + 14;
      if (input.previewLabel) {
        const h = wrap(input.previewLabel, 9, heading, CW - 24).length * 13 + 16;
        rounded(M, y, CW, h, colors.soft, 5);
        text(input.previewLabel, M + 12, y + 8, 9, heading, colors.navy, CW - 24);
        y += h + 12;
      }
    }
  };
  const newPage = () => {
    page = doc.addPage([W, H]);
    header(false);
  };
  const space = (height: number) => {
    if (y + height > H - 65) newPage();
  };
  const section = (title: string) => {
    space(wrap(title, 16, heading, CW).length * 20 + 44);
    y += text(title, M, y, 16, heading, colors.navy) + 8;
    rect(M, y, 34, 2, colors.cobalt);
    page.drawLine({
      start: { x: M + 42, y: H - y - 1 },
      end: { x: W - M, y: H - y - 1 },
      thickness: 0.5,
      color: colors.border,
    });
    y += 14;
  };
  const line = (label: string, value: string, strong = false) => {
    const font = strong ? heading : body;
    const amountWidth = font.widthOfTextAtSize(value, 11);
    const labelWidth = CW - amountWidth - 42;
    const height = Math.max(32, wrap(label, 10, font, labelWidth).length * 14 + 16);
    space(height);
    if (strong) rounded(M, y, CW, height, colors.soft, 4);
    text(label, M + 12, y + 8, 10, font, strong ? colors.navy : colors.ink, labelWidth);
    text(value, W - M - 12 - amountWidth, y + 8, 11, font, strong ? colors.navy : colors.ink);
    if (!strong)
      page.drawLine({
        start: { x: M + 12, y: H - y - height },
        end: { x: W - M - 12, y: H - y - height },
        thickness: 0.5,
        color: colors.border,
      });
    y += height;
  };
  header(true);
  const pct = input.adminFeePercent;
  const rightAt = (
    value: string,
    edge: number,
    top: number,
    size: number,
    font: PDFFont,
    color: ReturnType<typeof rgb>,
  ) => text(value, edge - font.widthOfTextAtSize(value, size), top, size, font, color);
  /** Tabela do demonstrativo: Hóspede | CPF | Entrada e saída | Plataforma | Bruto para divisão | STAYO | Proprietário. */
  const cols = [
    { l: "Hóspede", x: M + 6, w: 118 },
    { l: "CPF", x: M + 128, w: 70 },
    { l: "Entrada e saída", x: M + 200, w: 62 },
    { l: "Plataforma", x: M + 264, w: 50 },
    { l: "Líquido hospedagem", x: M + 316, w: 72, r: true },
    { l: displayRate === null ? "STAYO" : `STAYO (${displayRate}%)`, x: M + 392, w: 70, r: true },
    {
      l: displayRate === null ? "Proprietário" : `Proprietário (${100 - displayRate}%)`,
      x: M + 466,
      w: CW - 472,
      r: true,
    },
  ];
  const cell = (
    v: string,
    c: (typeof cols)[number],
    top: number,
    size: number,
    font: PDFFont,
    color: ReturnType<typeof rgb>,
  ) => {
    if (!c.r) return text(v, c.x, top, size, font, color, c.w);
    const lines = wrap(v, size, font, c.w);
    lines.forEach((l, i) =>
      page.drawText(l, {
        x: c.x + c.w - font.widthOfTextAtSize(l, size),
        y: H - top - size - i * (size + 3),
        size,
        font,
        color,
      }),
    );
    return lines.length * (size + 3);
  };
  const tableHead = () => {
    rounded(M, y, CW, 24, colors.navy, 4);
    cols.forEach((c) => cell(c.l, c, y + 8, 7, heading, colors.onSolid));
    y += 28;
  };
  const table = (title: string, flow: "stayo" | "platform_auto") => {
    const selected = rows.filter((r) => r.payout_flow === flow);
    if (!selected.length) return;
    space(110);
    y += text(title, M, y, 11, heading, colors.navy, CW) + 4;
    if (selected.some((r) => reviewSplit(r, pct).scenario))
      y +=
        text(
          "Estimativa com taxa de canal zero nas reservas diretas marcadas com *. Taxa a confirmar.",
          M,
          y,
          8,
          body,
          colors.muted,
          CW,
        ) + 4;
    if (flow === "platform_auto")
      y +=
        text(
          "Recebido pelo proprietário diretamente na plataforma: valores calculados, não são dívida da STAYO.",
          M,
          y,
          8,
          body,
          colors.muted,
          CW,
        ) + 4;
    tableHead();
    let sb = 0,
      ss = 0,
      so = 0,
      unknown = false;
    selected.forEach((r, i) => {
      const split = reviewSplit(r, pct);
      if (split.owner === null) unknown = true;
      const vals = [
        payoutRowLabel(r),
        payoutPdfDocument(r),
        isClosingItem(r)
          ? date(r.checkin_date)
          : `${date(r.checkin_date)} a ${date(r.checkout_date)}`,
        (isClosingItem(r) ? "Ajuste" : channels[r.channel] || "Outro") +
          (split.scenario ? " *" : ""),
        split.base === null ? "A conferir" : money(split.base),
        split.stayo === null
          ? "Não informado"
          : split.pct === displayRate
            ? money(split.stayo)
            : `${split.pct}% · ${money(split.stayo)}`,
        split.owner === null || split.pct === null
          ? "Não informado"
          : split.pct === displayRate
            ? money(split.owner)
            : `${100 - split.pct}% · ${money(split.owner)}`,
      ];
      const receipt = payoutReceiptLabel(r, pct);
      const rowHeight =
        Math.max(
          ...vals.map((v, k) => {
            const c = cols[k]!;
            return wrap(v, 8, k === 0 || k >= 4 ? heading : body, c.w).length * 12;
          }),
        ) + 10;
      const h = rowHeight + (receipt ? wrap(receipt, 8, body, CW - 16).length * 12 + 5 : 0);
      if (y + h > H - 70) {
        newPage();
        tableHead();
      }
      if (i % 2 === 0) rect(M, y, CW, h, colors.soft);
      vals.forEach((v, k) =>
        cell(
          v,
          cols[k]!,
          y + 5,
          8,
          k === 0 || k >= 4 ? heading : body,
          k === 6 ? colors.cobalt : colors.ink,
        ),
      );
      if (receipt) text(receipt, M + 6, y + rowHeight, 8, body, colors.navy, CW - 16);
      y += h;
      sb += split.base ?? 0;
      ss += split.stayo ?? 0;
      so += split.owner ?? 0;
    });
    space(34);
    rounded(M, y + 2, CW, 26, colors.navy, 4);
    text(
      `TOTAL · ${selected.length} ${selected.length === 1 ? "lançamento" : "lançamentos"}`,
      M + 6,
      y + 10,
      8,
      heading,
      colors.onSolid,
      200,
    );
    [
      [sb, 4],
      [ss, 5],
      [so, 6],
    ].forEach(([v, k]) =>
      cell(unknown ? "Não informado" : money(v!), cols[k!]!, y + 10, 8, heading, colors.onSolid),
    );
    y += 40;
  };
  table("Reservas com repasse administrado pela STAYO", "stayo");
  table("Repasse direto pela plataforma", "platform_auto");

  if (s.autoCount > 0) {
    space(70);
    section("Reservas com repasse automático da plataforma");
    line(
      "Valor calculado do proprietário",
      amounts.unavailable ? "Não informado" : money(s.autoOwnerCalculated),
    );
    line(
      "Pagamento confirmado",
      amounts.directPending || balance.autoConfirmed === null
        ? "A conferir"
        : money(balance.autoConfirmed),
    );
    line(
      "Pendente de comprovação",
      amounts.unavailable ? "Não informado" : money(s.autoOwnerUnproven),
      true,
    );
    y += 10;
  }
  if (s.pendingRecords.length) {
    space(60);
    section("Registros pendentes · documento parcial");
    for (const p of s.pendingRecords) {
      const label = payoutPendingLabel(p);
      space(wrap(label, 9, body, CW).length * 13 + 6);
      y += text(label, M, y, 9, body, colors.ink, CW) + 4;
    }
    y += 10;
  }
  if (!rows.length) y += text("Nenhuma reserva neste mês.", M, y, 10, body, colors.muted) + 16;
  if (expenses.length) section("Despesas do mês");
  for (const e of expenses) {
    const label = `${date(e.occurred_on)} · ${categories[e.category] || "Outro"} · ${e.description}${e.charged_to_owner ? "" : " (por conta da STAYO)"}`;
    space(Math.ceil(body.widthOfTextAtSize(label, 10) / (CW - 160)) * 14 + 30);
    line(label, money(e.amount_cents));
  }
  if (transfers.length) {
    y += 15;
    section("Repasses realizados pela STAYO");
  }
  for (const t of transfers)
    line(`${date(t.paid_on)} · ${t.method.toUpperCase()}`, money(t.amount_cents));
  y += 6;
  const ownerLabel = `Proprietário: ${input.ownerName || "Não informado"}`;
  const ownerHeight = wrap(ownerLabel, 9, heading, CW).length * 13;
  // Keep the entire closing statement together, including long identities and extra channels.
  const balanceTitleHeight = wrap("Balancete do mês", 16, heading, CW).length * 20 + 22;
  space(balanceTitleHeight + ownerHeight + 405 + (balance.hasOtherDirect ? 32 : 0));
  section("Balancete do mês");
  y += text(ownerLabel, M, y, 9, heading, colors.navy) + 6;
  rounded(M, y, CW, 48, colors.soft, 6);
  text(
    amounts.scenario ? "Total estimado do proprietário" : "Total do proprietário no mês",
    M + 12,
    y + 8,
    10,
    heading,
    colors.navy,
  );
  text(
    `${balance.reservationCount} ${balance.reservationCount === 1 ? "reserva" : "reservas"} · ${monthLabel}`,
    M + 12,
    y + 26,
    8,
    body,
    colors.muted,
  );
  rightAt(
    flowPending || amounts.directPending || balance.totalOwner === null
      ? "A conferir"
      : money(balance.totalOwner),
    W - M - 12,
    y + 13,
    17,
    heading,
    colors.navy,
  );
  y += 64;

  line(
    "Valor líquido de hospedagem das reservas",
    amounts.net === null ? "Não informado" : money(amounts.net),
    true,
  );
  line(
    `Parte STAYO (${payoutRateLabel(displayRate)}) · calculada`,
    amounts.stayo === null ? "Não informado" : money(amounts.stayo),
  );
  line(
    `Parte do proprietário (${payoutRateLabel(displayRate, true)}) · calculada`,
    amounts.owner === null ? "Não informado" : money(amounts.owner),
  );
  y += 10;

  const summaryWidth = (CW - 12) / 2;
  const saldoX = M + summaryWidth + 12;
  rounded(M, y, summaryWidth, 67, colors.soft, 6);
  rounded(saldoX, y, summaryWidth, 67, colors.cobalt, 6, true);
  airbnbIcon(M + 12, y + 12, 14);
  text(
    "Airbnb · pagamento direto confirmado",
    M + 34,
    y + 12,
    9,
    body,
    colors.muted,
    summaryWidth - 46,
  );
  text(
    amounts.directPending || balance.airbnbReceived === null
      ? "A conferir"
      : money(balance.airbnbReceived),
    M + 12,
    y + 34,
    18,
    heading,
    colors.navy,
    summaryWidth - 24,
  );
  text(
    partial
      ? s.balance < 0
        ? "Preliminar · a compensar"
        : "Saldo preliminar · a conciliar"
      : s.balance < 0
        ? "Saldo residual a compensar"
        : "Saldo residual a repassar",
    saldoX + 12,
    y + 12,
    9,
    heading,
    colors.onSolid,
    summaryWidth - 24,
  );
  text(
    flowPending ? "Não informado" : money(Math.abs(s.balance)),
    saldoX + 12,
    y + 34,
    18,
    heading,
    colors.onSolid,
    summaryWidth - 24,
  );
  y += 87;

  text("COMPOSIÇÃO DO REPASSE", M, y, 9, heading, colors.navy);
  y += 19;
  line(
    "(+) Total do proprietário nas reservas do mês",
    flowPending || amounts.directPending || balance.totalOwner === null
      ? "A conferir"
      : money(balance.totalOwner),
    true,
  );
  // Helvetica padrão usa WinAnsi, sem o sinal de menos U+2212.
  const deduction = input.assets ? "(−)" : "(-)";
  line(
    `${deduction} Pagamento direto confirmado · Airbnb`,
    amounts.directPending || balance.airbnbReceived === null
      ? "A conferir"
      : money(balance.airbnbReceived),
  );
  if (balance.hasOtherDirect)
    line(
      `${deduction} Pagamento direto confirmado · outras plataformas`,
      amounts.directPending || balance.otherDirectReceived === null
        ? "A conferir"
        : money(balance.otherDirectReceived),
    );
  line(`${deduction} Despesas extraordinárias do proprietário`, money(s.expenseTotal));
  rounded(M + 3, y + 10, CW - 6, 54, colors.cobalt, 6, true);
  text(
    flowPending
      ? "VALOR EM APURAÇÃO"
      : balance.closingAmount < 0
        ? "= VALOR A COMPENSAR ANTES DOS PAGAMENTOS"
        : "= VALOR APURADO ANTES DOS REPASSES STAYO",
    M + 15,
    y + 21,
    10,
    heading,
    colors.onSolid,
    CW - 190,
  );
  text(
    s.receivedOutside
      ? "Após recebimentos diretos e despesas"
      : "Participação do proprietário menos despesas",
    M + 15,
    y + 39,
    8,
    body,
    colors.onSolid,
    CW - 190,
  );
  rightAt(
    flowPending ? "Não informado" : money(Math.abs(balance.closingAmount)),
    W - M - 15,
    y + 24,
    20,
    heading,
    colors.onSolid,
  );
  y += 72;
  if (s.transferred > 0) line(`${deduction} Repasses STAYO já realizados`, money(s.transferred));
  line(
    partial
      ? s.balance < 0
        ? "= Preliminar · a compensar"
        : "= Saldo preliminar · a conciliar"
      : s.balance < 0
        ? "= Saldo residual a compensar"
        : "= Saldo residual a repassar",
    flowPending ? "Não informado" : money(Math.abs(s.balance)),
    true,
  );

  const decl = payoutDeclarations({
    hasAirbnbDirect: rows.some(
      (r) =>
        r.channel === "airbnb" &&
        (r.payout_flow === "platform_auto" || (closingReceivedCents(r, pct) ?? 0) > 0),
    ),
    partial,
  });
  space(decl.reduce((a, d) => a + wrap(d, 9, body, CW).length * 13 + 6, 190));
  y += 18;
  section("Declarações");
  for (const d of decl) y += text(d, M, y, 9, body, colors.ink, CW) + 6;
  // Encerramento: somente a imagem real enviada pelo usuário; nunca gerar uma assinatura.
  space(116);
  y += 12;
  if (signature) {
    const d = signature.scaleToFit(180, 48);
    page.drawImage(signature, { x: M, y: H - y - d.height, width: d.width, height: d.height });
    y += d.height + 6;
  } else {
    y +=
      text("Assinatura não configurada · documento não assinado", M, y, 9, body, colors.muted) + 8;
  }
  page.drawLine({
    start: { x: M, y: H - y },
    end: { x: M + 285, y: H - y },
    thickness: 0.7,
    color: colors.border,
  });
  y += 8;
  y += text("João Victor Fernandes Dantas", M, y, 10, heading, colors.navy, 360);
  text("Responsável pela administração · Stayo Gramado", M, y, 9, body, colors.muted, 360);
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    page = p;
    page.drawLine({
      start: { x: M, y: 44 },
      end: { x: W - M, y: 44 },
      thickness: 0.5,
      color: colors.border,
    });
    text(
      `Emitido em ${issued.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}${input.previewLabel ? " · PRÉVIA NÃO ASSINADA" : ""}${partial ? " · PARCIAL" : " · DEFINITIVO"}`,
      M,
      H - 34,
      8,
      body,
      colors.muted,
    );
    right(`Página ${i + 1} de ${pages.length}`, H - 34, 8, body, colors.muted);
  });
  doc.setTitle(`Relatório de repasse — ${input.property} — ${monthLabel}`);
  doc.setAuthor("STAYO Gramado");
  doc.setCreationDate(issued);
  return doc.save();
}
