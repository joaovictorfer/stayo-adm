import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { computeAnnualStatement, competenceOf } from "../payout-statement";
import { payoutPdfCpf, payoutPdfSplit, type PayoutPdfReservation, type PayoutPdfExpense, type PayoutPdfTransfer, type PayoutPdfPalette } from "./payout-pdf";

export interface AnnualPdfInput {
  property: string; propertyCode: string; ownerName?: string | null; ownerDocument?: string | null;
  year: number; includeFuture: boolean; adminFeePercent: number;
  reservations: PayoutPdfReservation[]; expenses: PayoutPdfExpense[]; transfers: PayoutPdfTransfer[];
  palette: PayoutPdfPalette; issuedAt?: Date; lastClosed?: string;
  assets?: { logo: Uint8Array; bodyFont: Uint8Array; headingFont: Uint8Array };
}
const money = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const date = (s: string) => s.slice(0, 10).split("-").reverse().join("/");
const channels: Record<string, string> = { airbnb: "Airbnb", booking: "Booking", decolar: "Decolar", direta: "Reserva direta", outro: "Outro" };
const monthName = (c: string) => { const n = new Date(`${c}-01T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", timeZone: "UTC" }); return n.charAt(0).toUpperCase() + n.slice(1); };
export function ownerDocumentLabel(v?: string | null) {
  const d = v?.replace(/\D/g, "") ?? "";
  if (d.length === 11) return `CPF ${payoutPdfCpf(d)}`;
  if (d.length === 14) return `CNPJ ${d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5")}`;
  return "Documento não informado";
}

/** Informe anual local: soma dos balancetes mensais, sem upload nem publicação. */
export async function generateAnnualPayoutPdf(input: AnnualPdfInput): Promise<Uint8Array> {
  const annual = computeAnnualStatement(input.year, input.adminFeePercent, input.reservations, input.expenses, input.transfers, { includeFuture: input.includeFuture, ...(input.lastClosed ? { lastClosed: input.lastClosed } : {}) });
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const body = await doc.embedFont(input.assets?.bodyFont ?? StandardFonts.Helvetica, { subset: true });
  const heading = await doc.embedFont(input.assets?.headingFont ?? StandardFonts.HelveticaBold, { subset: true });
  const logo = input.assets ? await doc.embedPng(input.assets.logo) : undefined;
  const C = Object.fromEntries(Object.entries(input.palette).map(([k, v]) => [k, rgb(...v)])) as Record<keyof PayoutPdfPalette, ReturnType<typeof rgb>>;
  const issued = input.issuedAt ?? new Date();
  const W = 595.28, H = 841.89, M = 27, CW = W - M * 2;
  let page: PDFPage = doc.addPage([W, H]);
  let y = 0;
  const wrap = (value: string, size: number, font: PDFFont, maxWidth: number) => {
    const lines: string[] = []; let line = "";
    for (const word of value.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= maxWidth || !line) { line = next; continue; }
      lines.push(line); line = word;
    }
    if (line) lines.push(line);
    return lines;
  };
  const text = (value: string, x: number, top: number, size = 10, font: PDFFont = body, color = C.ink, maxWidth = CW) => {
    const lines = wrap(value, size, font, maxWidth);
    lines.forEach((l, i) => page.drawText(l, { x, y: H - top - size - i * (size + 4), size, font, color }));
    return lines.length * (size + 4);
  };
  const rightAt = (value: string, edge: number, top: number, size = 10, font: PDFFont = body, color = C.ink) => page.drawText(value, { x: edge - font.widthOfTextAtSize(value, size), y: H - top - size, size, font, color });
  const rect = (x: number, top: number, w: number, h: number, color: ReturnType<typeof rgb>) => page.drawRectangle({ x, y: H - top - h, width: w, height: h, color });
  const header = () => {
    rect(0, 0, W, 58, C.navy);
    if (logo) { const d = logo.scaleToFit(52, 38); page.drawImage(logo, { x: M, y: H - 29 - d.height / 2, width: d.width, height: d.height }); }
    text("INFORME ANUAL DE REPASSES", M + 88, 17, 15, heading, C.onSolid, CW - 100);
    rect(M + 88, 38, 44, 2, C.gold);
    y = 72;
  };
  const space = (h: number) => { if (y + h > H - 65) { page = doc.addPage([W, H]); header(); } };
  const section = (title: string) => {
    space(60);
    y += text(title, M, y, 15, heading, C.navy) + 6;
    rect(M, y, 34, 2, C.cobalt); y += 12;
  };
  header();
  // Identificação
  y += text(input.property, M, y + 4, 18, heading, C.navy) + 6;
  y += text(`${input.propertyCode} · Ano ${input.year}${input.includeFuture ? " (inclui meses previstos)" : " (meses fechados)"}`, M, y, 10, body, C.muted) + 8;
  page.drawRectangle({ x: M, y: H - y - 46, width: CW, height: 46, color: C.soft });
  text(`Proprietário: ${input.ownerName || "Não informado"}`, M + 12, y + 8, 10, heading, C.navy, CW - 24);
  text(ownerDocumentLabel(input.ownerDocument), M + 12, y + 26, 9, body, C.muted, CW - 24);
  y += 58;
  if (annual.hasForecast || annual.incompleteMonths.length) {
    const msg = [annual.hasForecast ? "Documento informativo: inclui reservas futuras com valores previstos, sujeitos a alteração." : "", annual.incompleteMonths.length ? `Meses com valores ainda não informados: ${annual.incompleteMonths.map(monthName).join(", ")}.` : ""].filter(Boolean).join(" ");
    const h = wrap(msg, 9, body, CW - 24).length * 13 + 16;
    page.drawRectangle({ x: M, y: H - y - h, width: CW, height: h, color: C.soft, borderColor: C.gold, borderWidth: 1 });
    text(msg, M + 12, y + 8, 9, body, C.ink, CW - 24); y += h + 12;
  }
  // Resumo
  section("Resumo do ano");
  const T = annual.totals;
  const rows: [string, number, boolean?][] = [
    ["Reservas no período", -1],
    ["Valor bruto das reservas recebidas pela STAYO", T.stayoGross],
    ["(−) Taxas das plataformas", -T.platformFees],
    ["(−) Limpeza", -T.cleaning],
    [`(−) Administração STAYO (${input.adminFeePercent}%)`, -T.adminFee],
    ["= Parte do proprietário (reservas STAYO)", T.ownerShare, true],
    ["Valor bruto das reservas com repasse direto da plataforma", T.autoGross],
    ["Recebido diretamente pelo proprietário via plataforma", T.autoOwnerDirect, true],
    ["(−) Despesas cobradas do proprietário", -T.expenseTotal],
    ["Repasses realizados pela STAYO", T.transferred],
    [T.balance < 0 ? "Saldo a compensar" : "Saldo a repassar", Math.abs(T.balance), true],
  ];
  for (const [l, v, strong] of rows) {
    space(26);
    const font = strong ? heading : body;
    if (strong) rect(M, y, CW, 24, C.soft);
    text(l, M + 10, y + 7, 9.5, font, strong ? C.navy : C.ink, CW - 150);
    rightAt(v === -1 ? String(T.reservationCount) : money(v), W - M - 10, y + 7, 10, font, strong ? C.navy : C.ink);
    page.drawLine({ start: { x: M, y: H - y - 24 }, end: { x: W - M, y: H - y - 24 }, thickness: 0.4, color: C.border });
    y += 24;
  }
  y += 10;
  // Mês a mês
  section("Mês a mês");
  const cols = [{ l: "Mês", x: M + 6 }, { l: "Reservas", e: M + 170 }, { l: "Bruto", e: M + 260 }, { l: "Recebido direto", e: M + 350 }, { l: "Parte do prop.", e: M + 430 }, { l: "Repassado", e: W - M - 6 }];
  space(22); rect(M, y, CW, 20, C.navy);
  cols.forEach(c => c.e ? rightAt(c.l, c.e, y + 6, 8, heading, C.onSolid) : text(c.l, c.x!, y + 6, 8, heading, C.onSolid));
  y += 20;
  for (const m of annual.months) {
    space(20);
    const s = m.statement;
    const label = `${monthName(m.competence)}${m.forecast ? " · previsto" : ""}${!s.complete ? " · incompleto" : ""}`;
    text(label, M + 6, y + 5, 8.5, body, m.forecast ? C.muted : C.ink, 150);
    const vals = [String(m.reservationCount), money(s.autoGross + s.stayoGross), money(s.autoOwnerDirect), money(s.ownerShare), money(s.transferred)];
    vals.forEach((v, i) => rightAt(v, cols[i + 1]!.e!, y + 5, 8.5, body, m.forecast ? C.muted : C.ink));
    page.drawLine({ start: { x: M, y: H - y - 20 }, end: { x: W - M, y: H - y - 20 }, thickness: 0.4, color: C.border });
    y += 20;
  }
  y += 14;
  // Reservas
  section("Reservas do ano");
  const inYear = input.reservations.filter(r => annual.months.some(m => m.competence === competenceOf(r.checkin_date))).sort((a, b) => a.checkin_date.localeCompare(b.checkin_date));
  if (!inYear.length) y += text("Nenhuma reserva no período.", M, y, 10, body, C.muted);
  let current = "";
  for (const r of inYear) {
    const comp = competenceOf(r.checkin_date);
    if (comp !== current) { current = comp; space(44); y += 6; y += text(monthName(comp).toUpperCase(), M, y, 9, heading, C.cobalt) + 2; }
    const split = payoutPdfSplit(r, input.adminFeePercent);
    const direct = r.payout_flow === "platform_auto";
    const missing = (r.missing_amounts?.length ?? 0) > 0;
    const left = `${r.guest_name} · CPF ${payoutPdfCpf(r.guest_cpf)}`;
    const sub = `${r.reservation_code || "Sem código"} · ${channels[r.channel] || "Outro"} · ${date(r.checkin_date)}–${date(r.checkout_date)} · ${direct ? "repasse direto da plataforma" : "recebida pela STAYO"}`;
    const h = (wrap(left, 9, heading, CW - 150).length + wrap(sub, 8, body, CW - 150).length) * 12 + 12;
    space(h);
    text(left, M + 6, y + 5, 9, heading, C.navy, CW - 150);
    text(sub, M + 6, y + 5 + wrap(left, 9, heading, CW - 150).length * 13, 8, body, C.muted, CW - 150);
    rightAt(missing ? "Não informado" : money(r.gross_cents), W - M - 6, y + 5, 9, heading, C.navy);
    rightAt(missing ? "" : `Proprietário ${money(direct ? r.owner_direct_cents : split.owner)}`, W - M - 6, y + 19, 8, body, C.muted);
    page.drawLine({ start: { x: M, y: H - y - h }, end: { x: W - M, y: H - y - h }, thickness: 0.4, color: C.border });
    y += h;
  }
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    page = p;
    p.drawLine({ start: { x: M, y: 44 }, end: { x: W - M, y: 44 }, thickness: 0.5, color: C.border });
    text(`Emitido em ${issued.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} · STAYO Gramado`, M, H - 34, 8, body, C.muted);
    rightAt(`Página ${i + 1} de ${pages.length}`, W - M, H - 34, 8, body, C.muted);
  });
  doc.setTitle(`Informe anual de repasses — ${input.property} — ${input.year}`);
  doc.setAuthor("STAYO Gramado"); doc.setCreationDate(issued);
  return doc.save();
}
