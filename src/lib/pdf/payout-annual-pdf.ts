import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import {
  isStatementExcluded,
  computeAnnualStatement,
  competenceOf,
  compactCompetences,
} from "../payout-statement";
import {
  payoutDeclarations,
  payoutPdfCpf,
  payoutRowLabel,
  payoutReceiptLabel,
  payoutPdfDocument,
  payoutPdfSplit,
  type PayoutPdfReservation,
  type PayoutPdfExpense,
  type PayoutPdfTransfer,
  type PayoutPdfPalette,
} from "./payout-pdf";
import {
  payoutPendingLabel,
  payoutDisplayRate,
  payoutRateLabel,
  payoutPresentation,
  payoutHasUnresolvedFlow,
} from "../payout-presentation";
import type { PayoutSignature } from "./payout-signature";

export interface AnnualPdfInput {
  property: string;
  propertyCode: string;
  ownerName?: string | null;
  ownerDocument?: string | null;
  year: number;
  includeFuture: boolean;
  adminFeePercent: number | null;
  reservations: PayoutPdfReservation[];
  expenses: PayoutPdfExpense[];
  transfers: PayoutPdfTransfer[];
  palette: PayoutPdfPalette;
  issuedAt?: Date;
  lastClosed?: string;
  signature?: PayoutSignature;
  previewLabel?: string;
  assets?: { logo: Uint8Array; bodyFont: Uint8Array; headingFont: Uint8Array };
}
const money = (c: number | null) =>
  c === null
    ? "Não informado"
    : (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const date = (s: string) => s.slice(0, 10).split("-").reverse().join("/");
const channels: Record<string, string> = {
  airbnb: "Airbnb",
  booking: "Booking",
  decolar: "Decolar",
  direta: "Reserva direta",
  outro: "Outro",
};
const monthName = (c: string) => {
  const n = new Date(`${c}-01T12:00:00Z`).toLocaleDateString("pt-BR", {
    month: "long",
    timeZone: "UTC",
  });
  return n.charAt(0).toUpperCase() + n.slice(1);
};
export function ownerDocumentLabel(v?: string | null) {
  const d = v?.replace(/\D/g, "") ?? "";
  if (d.length === 11) return `CPF ${payoutPdfCpf(d)}`;
  if (d.length === 14)
    return `CNPJ ${d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5")}`;
  return "Documento não informado";
}

/** Informe anual local: soma dos balancetes mensais, sem upload nem publicação. */
export async function generateAnnualPayoutPdf(input: AnnualPdfInput): Promise<Uint8Array> {
  const annual = computeAnnualStatement(
    input.year,
    input.adminFeePercent,
    input.reservations,
    input.expenses,
    input.transfers,
    {
      includeFuture: input.includeFuture,
      ...(input.lastClosed ? { lastClosed: input.lastClosed } : {}),
    },
  );
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const body = await doc.embedFont(input.assets?.bodyFont ?? StandardFonts.Helvetica, {
    subset: true,
  });
  const heading = await doc.embedFont(input.assets?.headingFont ?? StandardFonts.HelveticaBold, {
    subset: true,
  });
  const logo = input.assets ? await doc.embedPng(input.assets.logo) : undefined;
  const signature = input.signature
    ? input.signature.mime === "image/png"
      ? await doc.embedPng(input.signature.bytes)
      : await doc.embedJpg(input.signature.bytes)
    : undefined;
  const C = Object.fromEntries(
    Object.entries(input.palette).map(([k, v]) => [k, rgb(...v)]),
  ) as Record<keyof PayoutPdfPalette, ReturnType<typeof rgb>>;
  const issued = input.issuedAt ?? new Date();
  const W = 595.28,
    H = 841.89,
    M = 27,
    CW = W - M * 2;
  let page: PDFPage = doc.addPage([W, H]);
  let y = 0;
  const wrap = (value: string, size: number, font: PDFFont, maxWidth: number) => {
    const lines: string[] = [];
    let line = "";
    for (const word of value.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= maxWidth || !line) {
        line = next;
        continue;
      }
      lines.push(line);
      line = word;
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
    color = C.ink,
    maxWidth = CW,
  ) => {
    const lines = wrap(value, size, font, maxWidth);
    lines.forEach((l, i) =>
      page.drawText(l, { x, y: H - top - size - i * (size + 4), size, font, color }),
    );
    return lines.length * (size + 4);
  };
  const rightAt = (
    value: string,
    edge: number,
    top: number,
    size = 10,
    font: PDFFont = body,
    color = C.ink,
  ) =>
    page.drawText(value, {
      x: edge - font.widthOfTextAtSize(value, size),
      y: H - top - size,
      size,
      font,
      color,
    });
  const rect = (x: number, top: number, w: number, h: number, color: ReturnType<typeof rgb>) =>
    page.drawRectangle({ x, y: H - top - h, width: w, height: h, color });
  const header = () => {
    rect(0, 0, W, 58, C.navy);
    if (logo) {
      const d = logo.scaleToFit(52, 38);
      page.drawImage(logo, { x: M, y: H - 29 - d.height / 2, width: d.width, height: d.height });
    }
    text(
      annual.isFinalBalance ? "INFORME ANUAL DE REPASSES" : "INFORME ANUAL DE REPASSES · PARCIAL",
      M + 88,
      17,
      15,
      heading,
      C.onSolid,
      CW - 100,
    );
    rect(M + 88, 38, 44, 2, C.gold);
    y = 72;
  };
  const newPage = () => {
    page = doc.addPage([W, H]);
    header();
  };
  const space = (h: number) => {
    if (y + h > H - 65) newPage();
  };
  const section = (title: string) => {
    space(60);
    y += text(title, M, y, 15, heading, C.navy) + 6;
    rect(M, y, 34, 2, C.cobalt);
    y += 12;
  };
  header();
  // Identificação
  y += text(input.property, M, y + 4, 18, heading, C.navy) + 6;
  y +=
    text(
      `${input.propertyCode} · Ano ${input.year}${input.includeFuture ? " (inclui meses previstos)" : " (somente meses incluídos até o último fechamento)"} · competência pela data de check-in`,
      M,
      y,
      10,
      body,
      C.muted,
    ) + 8;
  page.drawRectangle({ x: M, y: H - y - 46, width: CW, height: 46, color: C.soft });
  text(
    `Proprietário: ${input.ownerName || "Não informado"}`,
    M + 12,
    y + 8,
    10,
    heading,
    C.navy,
    CW - 24,
  );
  text(ownerDocumentLabel(input.ownerDocument), M + 12, y + 26, 9, body, C.muted, CW - 24);
  y += 58;
  if (input.previewLabel) {
    const h = wrap(input.previewLabel, 9, heading, CW - 24).length * 13 + 16;
    page.drawRectangle({ x: M, y: H - y - h, width: CW, height: h, color: C.soft });
    text(input.previewLabel, M + 12, y + 8, 9, heading, C.navy, CW - 24);
    y += h + 12;
  }
  if (annual.hasForecast || annual.incompleteMonths.length || annual.preliminaryMonths.length) {
    const msg = [
      annual.hasForecast
        ? "Documento informativo: inclui reservas futuras com valores previstos, sujeitos a alteração."
        : "",
      annual.incompleteMonths.length
        ? `Meses com valores não informados: ${compactCompetences(annual.incompleteMonths)}.`
        : "",
      annual.preliminaryMonths.length
        ? `Subtotal preliminar, não é fechamento definitivo: ${compactCompetences(annual.preliminaryMonths)}.`
        : "",
    ]
      .filter(Boolean)
      .join(" ");
    const h = wrap(msg, 9, body, CW - 24).length * 13 + 16;
    page.drawRectangle({
      x: M,
      y: H - y - h,
      width: CW,
      height: h,
      color: C.soft,
      borderColor: C.gold,
      borderWidth: 1,
    });
    text(msg, M + 12, y + 8, 9, body, C.ink, CW - 24);
    y += h + 12;
  }
  // Resumo
  section("Resumo do ano");
  const T = annual.totals;
  const included = input.reservations.filter(
    (r) =>
      !isStatementExcluded(r) &&
      annual.months.some((m) => m.competence === competenceOf(r.checkin_date)),
  );
  const displayRate = payoutDisplayRate(included, input.adminFeePercent);
  const amounts = payoutPresentation(included, input.adminFeePercent);
  const deduction = input.assets ? "(−)" : "(-)";
  const rows: [string, number | null, boolean?][] = [
    ["Reservas no período", -1],
    ["Valor líquido de hospedagem das reservas", amounts.net, true],
    [`Parte STAYO (${payoutRateLabel(displayRate)}) · calculada`, amounts.stayo],
    [`Parte do proprietário (${payoutRateLabel(displayRate, true)}) · calculada`, amounts.owner],
    [
      deduction + " Recebido pelo proprietário via plataforma · confirmado",
      amounts.ownerDirectConfirmed,
      true,
    ],
    [deduction + " Despesas cobradas do proprietário", T.expenseTotal],
    [deduction + " Repasses realizados pela STAYO", T.transferred],
    [
      `${annual.isFinalBalance ? "" : "Preliminar · "}${T.balance < 0 ? "Saldo residual a compensar" : "Saldo residual a repassar"}`,
      payoutHasUnresolvedFlow(included) ||
      annual.months.some(
        (m) =>
          m.statement.missingFeeCount ||
          m.statement.unavailableCount ||
          m.statement.invalidReceiptCount,
      )
        ? null
        : Math.abs(T.balance),
      true,
    ],
  ];
  for (const [l, v, strong] of rows) {
    space(26);
    const font = strong ? heading : body;
    if (strong) rect(M, y, CW, 24, C.soft);
    text(l, M + 10, y + 7, 9.5, font, strong ? C.navy : C.ink, CW - 150);
    rightAt(
      l === "Reservas no período" ? String(T.reservationCount) : money(v),
      W - M - 10,
      y + 7,
      10,
      font,
      strong ? C.navy : C.ink,
    );
    page.drawLine({
      start: { x: M, y: H - y - 24 },
      end: { x: W - M, y: H - y - 24 },
      thickness: 0.4,
      color: C.border,
    });
    y += 24;
  }
  y += 10;
  // Mês a mês: ao quebrar de página, repete o cabeçalho antes da próxima linha.
  section("Mês a mês");
  const cols = [
    { l: "Mês", x: M + 6 },
    { l: "Reservas", e: M + 170 },
    { l: "Líquido", e: M + 260 },
    { l: "STAYO¹", e: M + 350 },
    { l: "Proprietário¹", e: M + 430 },
    { l: "Repasses STAYO", e: W - M - 6 },
  ];
  const monthHeader = () => {
    rect(M, y, CW, 20, C.navy);
    cols.forEach((c) =>
      c.e
        ? rightAt(c.l, c.e, y + 6, 8, heading, C.onSolid)
        : text(c.l, c.x!, y + 6, 8, heading, C.onSolid),
    );
    y += 20;
  };
  space(22);
  monthHeader();
  for (const m of annual.months) {
    const showReceipts = m.statement.receivedOutside > 0 || m.statement.invalidReceiptCount > 0;
    const rowHeight = showReceipts ? 36 : 20;
    if (y + rowHeight > H - 65) {
      newPage();
      monthHeader();
    }
    const s = m.statement;
    const label = `${monthName(m.competence)}${m.forecast ? " · previsto" : ""}${!s.complete ? " · incompleto" : !s.isFinalBalance ? " · preliminar" : ""}`;
    text(label, M + 6, y + 5, 8.5, body, m.forecast ? C.muted : C.ink, 150);
    const monthAmounts = payoutPresentation(
      included.filter((r) => competenceOf(r.checkin_date) === m.competence),
      input.adminFeePercent,
    );
    const vals = [
      String(m.reservationCount),
      money(monthAmounts.net),
      money(monthAmounts.stayo),
      money(monthAmounts.owner),
      money(s.transferred),
    ];
    vals.forEach((v, i) =>
      rightAt(v, cols[i + 1]!.e!, y + 5, 8.5, body, m.forecast ? C.muted : C.ink),
    );
    if (showReceipts) {
      const unavailable =
        monthAmounts.ownerDirectConfirmed === null ||
        s.invalidReceiptCount ||
        s.unavailableCount ||
        s.missingFeeCount;
      text(
        "Recebido via plataforma " +
          money(monthAmounts.ownerDirectConfirmed) +
          " · " +
          (s.balance < 0 ? "Saldo a compensar " : "Saldo a repassar ") +
          (unavailable ? "A conferir" : money(Math.abs(s.balance))),
        M + 6,
        y + 20,
        8,
        body,
        C.navy,
        CW - 12,
      );
    }
    page.drawLine({
      start: { x: M, y: H - y - rowHeight },
      end: { x: W - M, y: H - y - rowHeight },
      thickness: 0.4,
      color: C.border,
    });
    y += rowHeight;
  }
  y += 6;
  space(32);
  y +=
    text(
      "¹ Participações calculadas sobre a hospedagem líquida. Os valores recebidos diretamente via plataforma são informados à parte dos repasses feitos pela STAYO.",
      M,
      y,
      8,
      body,
      C.muted,
      CW,
    ) + 10;
  // Reservas: mesma tabela do mensal; % só no cabeçalho, salvo exceção da reserva.
  section("Informe por hóspede");
  const pct = input.adminFeePercent;
  const inYear = included.sort((a, b) => a.checkin_date.localeCompare(b.checkin_date));
  if (!inYear.length) y += text("Nenhuma reserva no período.", M, y, 10, body, C.muted);
  const rc = [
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
    c: (typeof rc)[number],
    top: number,
    size: number,
    font: PDFFont,
    color: ReturnType<typeof rgb>,
  ) => {
    const lines = wrap(v, size, font, c.w);
    lines.forEach((l, i) =>
      page.drawText(l, {
        x: c.r ? c.x + c.w - font.widthOfTextAtSize(l, size) : c.x,
        y: H - top - size - i * (size + 3),
        size,
        font,
        color,
      }),
    );
  };
  const head = () => {
    rect(M, y, CW, 24, C.navy);
    rc.forEach((c) => cell(c.l, c, y + 8, 7, heading, C.onSolid));
    y += 26;
  };
  let current = "";
  inYear.forEach((r, i) => {
    const comp = competenceOf(r.checkin_date);
    const split = payoutPdfSplit(r, pct);
    const miss = r.missing_amounts?.some((k) => ["gross", "cleaning", "platform_fee"].includes(k));
    const vals = [
      payoutRowLabel(r),
      payoutPdfDocument(r),
      `${date(r.checkin_date)} a ${date(r.checkout_date)}`,
      channels[r.channel] || "Outro",
      miss ? "Não informado" : money(split.base),
      miss || split.stayo === null
        ? "Não informado"
        : split.pct === displayRate
          ? money(split.stayo)
          : `${split.pct}% · ${money(split.stayo)}`,
      miss || split.owner === null || split.pct === null
        ? "Não informado"
        : split.pct === displayRate
          ? money(split.owner)
          : `${100 - split.pct}% · ${money(split.owner)}`,
    ];
    const receipt = payoutReceiptLabel(r, pct);
    const rowHeight =
      Math.max(
        ...vals.map((v, k) => wrap(v, 8, k === 0 || k >= 4 ? heading : body, rc[k]!.w).length * 12),
      ) + 10;
    const h = rowHeight + (receipt ? wrap(receipt, 8, body, CW - 16).length * 12 + 5 : 0);
    if (comp !== current) {
      current = comp;
      space(60 + h);
      y += 6;
      y += text(monthName(comp).toUpperCase(), M, y, 9, heading, C.cobalt) + 2;
      head();
    } else if (y + h > H - 65) {
      newPage();
      head();
    }
    if (i % 2 === 0) rect(M, y, CW, h, C.soft);
    vals.forEach((v, k) =>
      cell(v, rc[k]!, y + 5, 8, k === 0 || k >= 4 ? heading : body, k === 6 ? C.cobalt : C.ink),
    );
    if (receipt) text(receipt, M + 6, y + rowHeight, 8, body, C.navy, CW - 16);
    y += h;
  });
  y += 14;
  const pending = annual.months.flatMap((m) =>
    m.statement.pendingRecords.map((p) => ({ competence: m.competence, record: p })),
  );
  if (pending.length) {
    section("Registros pendentes · documento parcial");
    for (const { competence, record } of pending) {
      const label = `${monthName(competence)} · ${payoutPendingLabel(record)}`;
      space(wrap(label, 9, body, CW).length * 13 + 6);
      y += text(label, M, y, 9, body, C.ink, CW) + 6;
    }
    y += 8;
  }
  const decl = payoutDeclarations({
    hasAirbnbDirect: inYear.some(
      (r) => r.payout_flow === "platform_auto" && r.channel === "airbnb",
    ),
    partial: !annual.isFinalBalance,
  });
  space(decl.reduce((a, d) => a + wrap(d, 9, body, CW).length * 13 + 6, 50));
  section("Declarações");
  for (const d of decl) y += text(d, M, y, 9, body, C.ink, CW) + 6;

  // Uma única assinatura real no encerramento; sem imagem, o documento declara não assinado.
  space(116);
  y += 12;
  if (signature) {
    const d = signature.scaleToFit(180, 48);
    page.drawImage(signature, { x: M, y: H - y - d.height, width: d.width, height: d.height });
    y += d.height + 6;
  } else {
    y += text("Assinatura não configurada · documento não assinado", M, y, 9, body, C.muted) + 8;
  }
  page.drawLine({
    start: { x: M, y: H - y },
    end: { x: M + 285, y: H - y },
    thickness: 0.7,
    color: C.border,
  });
  y += 8;
  y += text("João Victor Fernandes Dantas", M, y, 10, heading, C.navy, 360);
  text("Responsável pela administração · Stayo Gramado", M, y, 9, body, C.muted, 360);
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    page = p;
    p.drawLine({
      start: { x: M, y: 44 },
      end: { x: W - M, y: 44 },
      thickness: 0.5,
      color: C.border,
    });
    text(
      `Emitido em ${issued.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} · STAYO Gramado${input.previewLabel ? " · PRÉVIA NÃO ASSINADA" : ""}`,
      M,
      H - 34,
      8,
      body,
      C.muted,
    );
    rightAt(`Página ${i + 1} de ${pages.length}`, W - M, H - 34, 8, body, C.muted);
  });
  doc.setTitle(`Informe anual de repasses — ${input.property} — ${input.year}`);
  doc.setAuthor("STAYO Gramado");
  doc.setCreationDate(issued);
  return doc.save();
}
