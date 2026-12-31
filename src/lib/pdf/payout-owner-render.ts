import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { drawMonthlyLayout } from "./payout-monthly-layout";
import type { PayoutPdfInput } from "./payout-pdf";
import { ownerText, type OwnerSection } from "./payout-owner-lines";

type Branding = Pick<
  PayoutPdfInput,
  "palette" | "signature" | "issuedAt" | "assets" | "previewLabel"
>;
type Report = {
  title: string;
  property: string;
  period: string;
  owner?: string | null | undefined;
  sections: OwnerSection[];
  monthly?: { totalOwner: number | null };
  forecast?: boolean;
  extras?: { label: string; cents: number }[];
  notes?: (string | undefined)[];
};
const money = (value: number | null) =>
  value === null
    ? "A conferir"
    : (value / 100)
        .toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
        .replace(/\s/g, " ");
const rate = (value: number) => value.toLocaleString("pt-BR", { maximumFractionDigits: 6 }) + "%";

export async function renderOwnerReport(input: Branding, report: Report) {
  const { sections, extras = [] } = report;
  const partial = !!report.forecast || sections.some((s) => s.partial) || extras.length > 0;
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  // No mensal o subconjunto do fontkit pode perder glifos (inclusive algarismos) na impressão.
  const body = await doc.embedFont(input.assets?.bodyFont ?? StandardFonts.Helvetica, {
    subset: !report.monthly,
  });
  const bold = await doc.embedFont(input.assets?.headingFont ?? StandardFonts.HelveticaBold, {
    subset: !report.monthly,
  });
  const logo = input.assets ? await doc.embedPng(input.assets.logo) : null;
  const signature =
    input.signature && !input.previewLabel
      ? input.signature.mime === "image/png"
        ? await doc.embedPng(input.signature.bytes)
        : await doc.embedJpg(input.signature.bytes)
      : null;
  const colors = Object.fromEntries(
    Object.entries(input.palette).map(([k, v]) => [k, rgb(...v)]),
  ) as Record<keyof typeof input.palette, ReturnType<typeof rgb>>;
  const { navy, ink, muted, onSolid, border, soft } = colors;
  const green = rgb(0.09, 0.31, 0.28),
    mint = rgb(0.91, 0.96, 0.94);
  const w = 595.28,
    h = 841.89,
    m = 35,
    end = w - m,
    cw = end - m,
    bottom = h - 57;
  let page: PDFPage,
    y = 0;
  const clean = (value: string) =>
    value
      .replace(/\s+/g, " ")
      .trim()
      .replace(input.assets ? /\p{Cc}/gu : /[^\x20-\x7E\xA0-\xFF–—’“”•]/gu, " ");
  const lines = (value: string, width: number, size: number, font: PDFFont = body) => {
    const out: string[] = [];
    let part = "";
    for (const word of clean(value).split(" ")) {
      const next = part ? part + " " + word : word;
      if (font.widthOfTextAtSize(next, size) <= width) {
        part = next;
        continue;
      }
      if (part) out.push(part);
      part = "";
      for (const letter of word) {
        if (font.widthOfTextAtSize(part + letter, size) > width) {
          out.push(part);
          part = "";
        }
        part += letter;
      }
    }
    if (part) out.push(part);
    return out;
  };
  function text(
    value: string,
    x: number,
    top: number,
    size: number,
    font = body,
    color = ink,
    right = false,
    width = cw,
  ) {
    const s = clean(value);
    const measured = font.widthOfTextAtSize(s, size);
    const scale = measured > width ? width / measured : 1;
    page.drawText(s, {
      x: right ? x - measured * scale : x,
      y: h - top - size,
      size: size * scale,
      color,
      font,
    });
  }
  function rect(top: number, height: number, color = soft, x = m, width = cw) {
    page.drawRectangle({ x, y: h - top - height, width, height, color });
  }
  function header() {
    page = doc.addPage([w, h]);
    rect(0, 85, navy, 0, w);
    if (logo) {
      const d = logo.scaleToFit(82, 59);
      page.drawImage(logo, { x: m + (82 - d.width) / 2, y: h - 42.5 - d.height / 2, ...d });
    }
    const x = logo ? m + 102 : m;
    text(
      ownerText(report.title) || "Demonstrativo de repasse",
      x,
      29,
      18,
      bold,
      onSolid,
      false,
      end - x - 151,
    );
    if (report.monthly) {
      const label = [
        ownerText(input.previewLabel) || (!signature ? "PRÉVIA" : ""),
        partial ? "PARCIAL" : "",
      ]
        .filter(Boolean)
        .join(" / ");
      if (label) text(label, end, 34, 9.5, bold, onSolid, true, 147);
    } else text(report.period, end, 32, 12, bold, onSolid, true, 147);
    y = 109;
  }
  function space(need: number) {
    if (y + need > bottom) header();
  }
  function paragraph(value: string, size = 10, font = body, color = muted, gap = 5) {
    const list = lines(value, cw, size, font);
    for (const line of list) {
      space(size + 5);
      text(line, m, y, size, font, color);
      y += size + 4;
    }
    if (list.length) y += gap;
  }
  function pair(title: string, amount: string, highlight = false) {
    const wraps = lines(title, cw - 171, highlight ? 14 : 11, highlight ? bold : body);
    const height = (highlight ? 49 : 28) + Math.max(0, wraps.length - 1) * 17;
    space(height);
    if (highlight) rect(y, height, mint);
    wraps.forEach((s, i) =>
      text(
        s,
        m + 11,
        y + (highlight ? 14 : 6) + i * 17,
        highlight ? 14 : 11,
        highlight ? bold : body,
        highlight ? green : ink,
      ),
    );
    text(
      amount,
      end - 11,
      y + (highlight ? 10 : 5),
      highlight ? 19 : 11.6,
      bold,
      highlight ? green : navy,
      true,
      151,
    );
    y += height;
  }
  header();
  if (report.monthly) {
    const section = sections[0];
    if (!section || sections.length !== 1) throw new Error("Selecione um único mês e imóvel.");
    const cover = input.assets?.cover
      ? await doc.embedJpg(input.assets.cover).catch(() => null)
      : null;
    y = drawMonthlyLayout(
      {
        get page() {
          return page;
        },
        header,
        text,
        lines,
        rect,
        body,
        bold,
        h,
        m,
        end,
        bottom,
        navy,
        ink,
        muted,
        green,
        mint,
        soft,
        border,
        money,
        rate,
      },
      {
        section,
        property: report.property,
        owner: report.owner,
        period: report.period,
        totalOwner: report.monthly.totalOwner,
        cover,
        signed: !!signature,
      },
    );
    return finish();
  }
  paragraph(ownerText(report.property), 21, bold, navy, 0);
  paragraph(ownerText(report.owner), 11, body, muted, 1);
  if (partial || input.previewLabel) {
    const label = [
      ownerText(input.previewLabel),
      partial ? "PARCIAL" : "",
      report.forecast ? "Inclui previsão" : "",
    ]
      .filter(Boolean)
      .join("    /    ");
    paragraph(label, 10, bold, muted, 2);
  }
  y += 17;
  if (!sections.length) paragraph("Sem lançamentos no período.");
  for (const section of sections) {
    const { name, rows, rate: pct } = section;
    function head() {
      if (name) paragraph(name, 13, bold, navy, 5);
      rect(y, 31);
      text("Canal ou extra", m + 11, y + 9, 10, bold, navy);
      text("Período", m + 157, y + 9, 10, bold, navy);
      text(
        "Stayo" + (pct === null ? "" : " " + rate(pct)),
        end - 151,
        y + 9,
        10,
        bold,
        navy,
        true,
        104,
      );
      text(
        "Proprietário" + (pct === null ? "" : " " + rate(100 - pct)),
        end - 11,
        y + 9,
        10,
        bold,
        navy,
        true,
        135,
      );
      y += 31;
    }
    const titleHeight = lines(name, cw, 13, bold).length * 17 + 6;
    let needHead = true;
    for (const row of rows) {
      const details = [
        row.pendingIdentity ? "Reserva em conferência" : "",
        row.received === null
          ? "Recebimento a conferir"
          : row.received
            ? money(row.received) +
              " já recebidos " +
              (row.channel === "Direta" ? "diretamente" : "via " + row.channel)
            : "",
        row.note,
      ]
        .filter(Boolean)
        .join("  ·  ");
      const detail = lines(details, cw - 22, 9.7);
      const rowHeight = (row.code || row.item ? 49 : 37) + detail.length * 13;
      const room = bottom - 109 - titleHeight - 31;
      if (rowHeight > room)
        throw new Error("Encurte a observação desta reserva antes de gerar o relatório.");
      if (y + rowHeight + (needHead ? 31 + titleHeight : 0) > bottom) {
        header();
        needHead = true;
      }
      if (needHead) {
        head();
        needHead = false;
      }
      const mixed = pct === null && row.pct !== null;
      const share = (cents: number | null, shareRate: number | null) =>
        mixed && shareRate !== null ? rate(shareRate) + " · " + money(cents) : money(cents);
      const top = y + (row.code || row.item ? 9 : 10);
      const color = row.item
        ? green
        : row.channel === "Airbnb"
          ? rgb(0.78, 0.18, 0.26)
          : row.channel === "Booking"
            ? rgb(0.05, 0.26, 0.62)
            : navy;
      text(row.label, m + 11, top, 11.6, bold, color, false, 140);
      const reference = [row.item && row.channel !== "Outro" ? row.channel : "", row.code]
        .filter(Boolean)
        .join(" · ");
      if (reference) text(reference, m + 11, top + 16, 9.5, body, muted, false, 142);
      text(row.stay, m + 157, top + 1, 10.7, body, ink, false, 102);
      text(share(row.stayo, row.pct), end - 151, top, 11.5, body, ink, true, 107);
      text(
        share(row.owner, row.pct === null ? null : 100 - row.pct),
        end - 11,
        top,
        11.5,
        bold,
        navy,
        true,
        133,
      );
      detail.forEach((s, i) =>
        text(s, m + 11, y + rowHeight - 20 - (detail.length - i - 1) * 13, 9.7, body, muted),
      );
      y += rowHeight;
      rect(y - 0.6, 0.6, border);
    }
    if (!rows.length) {
      space(35 + titleHeight);
      if (name) paragraph(name, 13, bold, navy);
      paragraph(section.manual ? "Reservas ocultas nesta versão." : "Sem reservas no período.");
    } else if (rows.length > 1) {
      space(35);
      text(
        section.manual ? "Total das linhas exibidas" : "Total",
        m + 11,
        y + 10,
        11.5,
        bold,
        navy,
      );
      text(money(section.stayo), end - 151, y + 10, 11.5, bold, navy, true, 105);
      text(money(section.owner), end - 11, y + 10, 11.5, bold, navy, true, 132);
      y += 35;
    }
    for (const code of section.unavailable)
      paragraph(code + " · Fora do cálculo até a conferência.");
    if (section.scenario)
      paragraph("Estimativa com taxa de canal zero nas reservas diretas. Valor a confirmar.");
    if (section.manual)
      paragraph(
        "Há ajustes apenas na apresentação. O saldo considera todos os registros financeiros originais.",
      );
    if (rows.some((r) => r.differs))
      paragraph(
        "O valor pago pela plataforma difere da parcela calculada. A diferença não entra no saldo da Stayo.",
      );
    if (sections.length > 1) {
      pair(
        "Já recebido",
        money(section.platform === null ? null : section.platform + section.paid),
      );
      if (section.expenses) pair("Despesas do proprietário", money(section.expenses));
      pair(
        section.balance !== null && section.balance < 0 ? "A compensar" : "A repassar",
        money(section.balance === null ? null : Math.abs(section.balance)),
      );
    }
    y += 17;
  }
  function sum(key: "platform" | "balance" | "paid" | "expenses") {
    return sections.some((s) => s[key] === null)
      ? null
      : sections.reduce((a, s) => a + (s[key] ?? 0), 0);
  }
  const balance = sum("balance"),
    platform = sum("platform"),
    paid = sum("paid") ?? 0,
    expenses = sum("expenses");
  const both = platform !== null && platform > 0 && paid > 0;
  const negative = balance !== null && balance < 0;
  space(130 + (both ? 28 : 0) + (expenses ? 28 : 0));
  if (both) {
    pair("Recebido das plataformas", money(platform));
    pair("Repassado pela Stayo", money(paid));
  }
  pair(
    platform === null || both || (!paid && !platform)
      ? "Já recebido pelo proprietário"
      : paid
        ? "Já repassado pela Stayo"
        : "Já recebido via plataforma",
    money(platform === null ? null : paid + platform),
  );
  if (expenses) pair("Despesas do proprietário", money(expenses));
  y += 6;
  pair(
    balance === null
      ? "Saldo"
      : negative
        ? "Saldo a compensar"
        : balance === 0
          ? "Saldo a repassar"
          : "Falta repassar",
    balance === null ? "VALOR EM APURAÇÃO" : money(Math.abs(balance)),
    true,
  );
  y += 13;
  if (extras.length) {
    paragraph("Ajustes só do documento · sem efeito no saldo", 11, bold, navy);
    let adjustment = 0;
    for (const extra of extras) {
      if (extra.label.trim() && !ownerText(extra.label))
        throw new Error("Revise as linhas extras. O relatório não aceita custos internos.");
      pair(ownerText(extra.label) || "Ajuste", money(extra.cents));
      adjustment += extra.cents;
    }
    pair("Total do documento com ajustes", money(balance === null ? null : balance + adjustment));
  }
  for (const note of report.notes ?? []) paragraph(ownerText(note));
  return finish();
  function finish() {
    if (signature) {
      const d = signature.scaleToFit(138, 40);
      space(66);
      page!.drawImage(signature, { x: m, y: h - y - d.height, ...d });
      text("João Victor Fernandes Dantas · Stayo Gramado", m, y + d.height + 3, 9, bold, muted);
    }
    const issued = (input.issuedAt ?? new Date()).toLocaleDateString("pt-BR", {
      timeZone: "America/Sao_Paulo",
    });
    const pages = doc.getPages();
    pages.forEach((p, i) => {
      page = p;
      rect(h - 45, 0.6, border);
      text(
        issued +
          "   ·   " +
          (signature
            ? "Este demonstrativo não comprova pagamento."
            : "Prévia sem assinatura ou quitação."),
        m,
        h - 33,
        9,
        body,
        muted,
      );
      text(i + 1 + " / " + pages.length, end, h - 33, 9, bold, muted, true);
    });
    return doc.save();
  }
}
