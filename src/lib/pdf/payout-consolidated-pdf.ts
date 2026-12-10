import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { buildConsolidated, type ConsolidatedEdits, type ConsolidatedProperty } from "../payout-consolidated";
import { payoutDeclarations, payoutPdfDocument, type PayoutPdfPalette } from "./payout-pdf";
import type { PayoutSignature } from "./payout-signature";

export interface ConsolidatedPdfInput {
  competence: string; properties: ConsolidatedProperty[]; edits: ConsolidatedEdits;
  palette: PayoutPdfPalette; signature?: PayoutSignature; issuedAt?: Date;
  assets?: { logo: Uint8Array; bodyFont: Uint8Array; headingFont: Uint8Array };
}
const money = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const date = (s: string) => s.slice(0, 10).split("-").reverse().join("/");
const channels: Record<string, string> = { airbnb: "Airbnb", booking: "Booking", decolar: "Decolar", direta: "Direta", outro: "Outro" };
const categories: Record<string, string> = { manutencao: "Manutenção", lavanderia: "Lavanderia", compras: "Compras / enxoval", limpeza: "Limpeza", taxas: "Taxas", implantacao: "Taxa de implantação", outro: "Outro" };

/** Consolidated multi-property report; document edits are applied here only and never persisted. */
export async function generateConsolidatedPayoutPdf(input: ConsolidatedPdfInput): Promise<Uint8Array> {
  const c = buildConsolidated(input.competence, input.properties, input.edits);
  const doc = await PDFDocument.create(); doc.registerFontkit(fontkit);
  const body = await doc.embedFont(input.assets?.bodyFont ?? StandardFonts.Helvetica, { subset: true });
  const heading = await doc.embedFont(input.assets?.headingFont ?? StandardFonts.HelveticaBold, { subset: true });
  const logo = input.assets ? await doc.embedPng(input.assets.logo) : undefined;
  const signature = input.signature ? (input.signature.mime === "image/png" ? await doc.embedPng(input.signature.bytes) : await doc.embedJpg(input.signature.bytes)) : undefined;
  const col = Object.fromEntries(Object.entries(input.palette).map(([k, v]) => [k, rgb(...v)])) as Record<keyof PayoutPdfPalette, ReturnType<typeof rgb>>;
  const issued = input.issuedAt ?? new Date();
  const monthLabel = new Date(`${input.competence}-01T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
  const W = 595.28, H = 841.89, M = 27, CW = W - M * 2;
  let page: PDFPage = doc.addPage([W, H]); let y = 0;
  const wrap = (v: string, size: number, font: PDFFont, max: number) => {
    const out: string[] = []; let line = "";
    for (const word of v.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= max || !line) line = next; else { out.push(line); line = word; }
    }
    if (line) out.push(line); return out;
  };
  const text = (v: string, x: number, top: number, size = 10, font = body, color = col.ink, max = CW) => {
    const lines = wrap(v, size, font, max);
    lines.forEach((l, i) => page.drawText(l, { x, y: H - top - size - i * (size + 4), size, font, color }));
    return lines.length * (size + 4);
  };
  const rightAt = (v: string, edge: number, top: number, size: number, font: PDFFont, color: ReturnType<typeof rgb>) => text(v, edge - font.widthOfTextAtSize(v, size), top, size, font, color);
  const rect = (x: number, top: number, w: number, h: number, color: ReturnType<typeof rgb>) => page.drawRectangle({ x, y: H - top - h, width: w, height: h, color });
  const title = (input.edits.title?.trim() || "RELATÓRIO CONSOLIDADO DE REPASSE") + (c.partial ? " · PARCIAL" : "");
  const header = () => {
    rect(0, 0, W, 58, col.navy);
    if (logo) { const d = logo.scaleToFit(52, 38); page.drawImage(logo, { x: M, y: H - 29 - d.height / 2, width: d.width, height: d.height }); }
    text(title.toUpperCase(), M + 88, 17, 14, heading, col.onSolid, CW - 100);
    rect(M + 88, 38, 44, 2, col.gold); y = 72;
  };
  const space = (h: number) => { if (y + h > H - 65) { page = doc.addPage([W, H]); header(); } };
  const section = (t: string) => { space(48); y += text(t, M, y, 14, heading, col.navy) + 6; rect(M, y, 34, 2, col.cobalt); y += 12; };
  const line = (label: string, value: string, strong = false) => {
    const font = strong ? heading : body; const vw = font.widthOfTextAtSize(value, 10);
    const h = Math.max(26, wrap(label, 10, font, CW - vw - 40).length * 14 + 12); space(h);
    if (strong) rect(M, y, CW, h, col.soft);
    text(label, M + 10, y + 6, 10, font, strong ? col.navy : col.ink, CW - vw - 40);
    rightAt(value, W - M - 10, y + 6, 10, font, strong ? col.navy : col.ink);
    if (!strong) page.drawLine({ start: { x: M + 10, y: H - y - h }, end: { x: W - M - 10, y: H - y - h }, thickness: 0.5, color: col.border });
    y += h;
  };
  header();
  const owners = [...new Set(input.properties.map(p => p.ownerName).filter(Boolean))].join(" · ");
  y += text(input.properties.map(p => p.name).join(" · "), M, y, 15, heading, col.navy) + 4;
  y += text(`Proprietário: ${owners || "Não informado"}`, M, y, 10, heading, col.navy) + 2;
  y += text(`Período de apuração: ${monthLabel} · competência pela data de check-in`, M, y, 10, body, col.muted) + 14;

  section("Resumo consolidado");
  for (const s of c.sections) line(`${s.property.name} · ${s.rows.length} reserva(s) · saldo do imóvel`, money(s.balance.statement.balance));
  line("Valor líquido de hospedagem", money(c.totals.base));
  line("Parte STAYO · calculada", money(c.totals.stayo));
  line("Parte do proprietário · calculada", money(c.totals.owner));
  if (c.totals.expenses) line("(-) Despesas e abatimentos registrados", money(c.totals.expenses));
  if (c.totals.transferred) line("(-) Repasses STAYO já realizados", money(c.totals.transferred));
  y += 8;

  const cols = [{ x: M + 6, w: 120 }, { x: M + 130, w: 74 }, { x: M + 208, w: 70 }, { x: M + 282, w: 48 }, { x: M + 334, w: 74, r: 1 }, { x: M + 412, w: 66, r: 1 }, { x: M + 482, w: CW - 488, r: 1 }];
  const cell = (v: string, k: number, top: number, font: PDFFont, color: ReturnType<typeof rgb>) => { const cc = cols[k]!; return cc.r ? rightAt(v, cc.x + cc.w, top, 8, font, color) : text(v, cc.x, top, 8, font, color, cc.w); };
  const head = (pct: number) => { rect(M, y, CW, 22, col.navy); ["Hóspede", "CPF", "Entrada e saída", "Canal", "Líquido", `STAYO (${pct}%)`, `Proprietário (${100 - pct}%)`].forEach((l, k) => cell(l, k, y + 7, heading, col.onSolid)); y += 26; };
  for (const s of c.sections) {
    section(`${s.property.name} · ${s.property.code}`);
    if (s.property.ownerName) y += text(`Proprietário: ${s.property.ownerName}`, M, y, 9, body, col.muted) + 4;
    if (!s.rows.length) { y += text("Nenhuma reserva listada neste mês.", M, y, 9, body, col.muted) + 10; }
    else {
      space(60); head(s.property.adminFeePercent);
      s.rows.forEach((r, i) => {
        const rv = r.reservation;
        const vals = [rv.guest_name, payoutPdfDocument(rv), `${date(rv.checkin_date)} a ${date(rv.checkout_date)}`, channels[rv.channel] || "Outro",
          r.unknown ? "Não informado" : money(r.base), r.unknown ? "Não informado" : money(r.stayo), r.unknown ? "Não informado" : money(r.owner)];
        const h = Math.max(...vals.map((v, k) => wrap(v, 8, body, cols[k]!.w).length * 11)) + 10;
        if (y + h > H - 70) { page = doc.addPage([W, H]); header(); head(s.property.adminFeePercent); }
        if (i % 2 === 0) rect(M, y, CW, h, col.soft);
        vals.forEach((v, k) => cell(v, k, y + 5, k === 0 || k >= 4 ? heading : body, k === 6 ? col.cobalt : col.ink));
        y += h;
      });
      y += 6;
    }
    for (const e of s.expenses) line(`${date(e.occurred_on)} · ${categories[e.category] || "Outro"} · ${e.description}${e.charged_to_owner ? "" : " (por conta da STAYO)"}`, `- ${money(e.amount_cents)}`);
    y += 6;
  }

  section("Fechamento");
  line("Saldo dos imóveis após abatimentos", money(c.totals.realBalance), true);
  for (const e of c.extras) line(e.label || "Lançamento avulso", `${e.cents < 0 ? "- " : "+ "}${money(Math.abs(e.cents))}`);
  space(60); rect(M, y + 6, CW, 46, col.cobalt);
  text(c.partial ? "= TOTAL PRELIMINAR · A CONCILIAR" : c.totals.documentBalance < 0 ? "= TOTAL A COMPENSAR" : "= TOTAL A REPASSAR", M + 12, y + 20, 10, heading, col.onSolid, CW - 200);
  rightAt(money(Math.abs(c.totals.documentBalance)), W - M - 12, y + 18, 18, heading, col.onSolid);
  y += 64;
  if (input.edits.notes?.trim()) { section("Observações"); y += text(input.edits.notes.trim(), M, y, 9, body, col.ink) + 8; }

  const hasAirbnb = input.properties.some(p => p.reservations.some(r => r.payout_flow === "platform_auto" && r.channel === "airbnb"));
  const decl = input.edits.declarations?.trim() ? input.edits.declarations.trim().split(/\n+/) : payoutDeclarations({ hasAirbnbDirect: hasAirbnb, partial: c.partial });
  section("Declarações");
  for (const d of decl) { space(wrap(d, 9, body, CW).length * 13 + 6); y += text(d, M, y, 9, body, col.ink) + 6; }
  space(110); y += 12;
  if (signature) { const d = signature.scaleToFit(180, 48); page.drawImage(signature, { x: M, y: H - y - d.height, width: d.width, height: d.height }); y += d.height + 6; }
  else y += text("Assinatura não configurada · documento não assinado", M, y, 9, body, col.muted) + 8;
  page.drawLine({ start: { x: M, y: H - y }, end: { x: M + 285, y: H - y }, thickness: 0.7, color: col.border }); y += 8;
  y += text("João Victor Fernandes Dantas", M, y, 10, heading, col.navy, 360);
  text("Responsável pela administração · Stayo Gramado", M, y, 9, body, col.muted, 360);
  const pages = doc.getPages();
  pages.forEach((p, i) => { page = p;
    page.drawLine({ start: { x: M, y: 44 }, end: { x: W - M, y: 44 }, thickness: 0.5, color: col.border });
    text(`Emitido em ${issued.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}${c.partial ? " · PARCIAL" : " · DEFINITIVO"}`, M, H - 34, 8, body, col.muted);
    rightAt(`Página ${i + 1} de ${pages.length}`, W - M, H - 34, 8, body, col.muted);
  });
  doc.setTitle(`Relatório consolidado de repasse — ${monthLabel}`); doc.setAuthor("STAYO Gramado"); doc.setCreationDate(issued);
  return doc.save();
}
