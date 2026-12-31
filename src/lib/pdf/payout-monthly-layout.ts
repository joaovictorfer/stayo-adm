import { rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib";
import { ownerText, type OwnerSection } from "./payout-monthly-data";

import { airbnbPath } from "./payout-pdf";
type Row = OwnerSection["rows"][number];
type Sheet = {
  readonly page: PDFPage;
  header: (detail?: boolean) => void;
  body: PDFFont;
  bold: PDFFont;
  navy: RGB;
  ink: RGB;
  muted: RGB;
  green: RGB;
  mint: RGB;
  soft: RGB;
  border: RGB;
  h: number;
  m: number;
  end: number;
  bottom: number;
  text: (
    s: string,
    x: number,
    y: number,
    size: number,
    font?: PDFFont,
    color?: RGB,
    right?: boolean,
    width?: number,
  ) => void;
  lines: (s: string, width: number, size: number, font?: PDFFont) => string[];
  rect: (top: number, height: number, color?: RGB, x?: number, width?: number) => void;
  money: (cents: number | null) => string;
  rate: (pct: number) => string;
};
type Month = {
  section: OwnerSection;
  property: string;
  owner?: string | null | undefined;
  period: string;
  cover: PDFImage | null;
  signature: PDFImage | null;
  hideBalance: boolean;
};

// Só recebimentos identificados na reserva recebem um ícone de pagamento.
// A baixa mensal já está no saldo e não permite atribuir uma quitação individual.
function receipt(row: Row, paid: number) {
  if (row.received === null || row.owner === null) return "—";
  if (row.received > 0) {
    if (row.differs) return "Via plataforma";
    return row.received === row.owner ? "Pago" : "Parcial";
  }
  if (!row.owner) return "—";
  return paid > 0 ? "Repasse mensal" : "A repassar";
}

export function drawMonthlyLayout(sheet: Sheet, month: Month) {
  const {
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
    rate,
  } = sheet;
  const { section, property, owner, period, cover } = month;
  const { rows, rate: pct, platform, paid, balance } = section;
  const money = (value: number | null) => (value === null ? "—" : sheet.money(value));
  const cw = end - m;
  const success = rgb(0.06, 0.45, 0.24);
  const line = (top: number) => rect(top, 0.6, border);
  const count = rows.filter((r) => !r.item).length;
  const nights = rows.some((r) => r.nights === null)
    ? null
    : rows.reduce((n, r) => n + (r.nights ?? 0), 0);
  const plural = (n: number, s: string) => n + " " + s + (n === 1 ? "" : "s");
  const summary = section.unavailable
    ? count
      ? plural(count, "reserva") + (count === 1 ? " considerada" : " consideradas")
      : "Em apuração"
    : [plural(count, "reserva"), nights === null ? "" : plural(nights, "noite")]
        .filter(Boolean)
        .join("   /   ");
  const safeProperty = ownerText(property) || "—";
  const safeOwner = ownerText(owner) || "—";
  const col = end - (cover ? 120 : 0);
  text(safeProperty, m, 101, 28, bold, navy, false, col - m);
  const periodX = m + Math.round((col - m) * 0.49);
  text("PROPRIETÁRIO", m, 146, 8.5, bold, muted);
  text("PERÍODO DE APURAÇÃO", periodX, 146, 8.5, bold, muted);
  text(safeOwner, m, 161, 12.8, body, ink, false, periodX - m - 9);
  text(period, periodX, 161, 12.8, body, ink, false, col - periodX);
  if (cover) {
    const dims = cover.scaleToFit(105, 76);
    sheet.page.drawImage(cover, { x: end - dims.width, y: h - 137 - dims.height / 2, ...dims });
  }
  line(197);
  text("Balancete do mês", m, 211, 16, bold, navy);
  const differs = rows.some((r) => r.differs);
  const received = platform === null ? null : platform + paid;

  // O valor do mês é contratual. A baixa só reduz o que ainda está em aberto.
  const total =
    section.net === null || section.stayo === null
      ? null
      : section.net - section.stayo - section.expenses;
  const open = month.hideBalance ? null : balance;
  const paidInFull = open === 0 && !!received && received > 0 && !differs;
  const state = section.historical
    ? "No fechamento"
    : open === null
      ? "Em apuração"
      : open < 0
        ? "A compensar"
        : paidInFull
          ? "Pago"
          : open === 0
            ? "Sem valor em aberto"
            : received
              ? "Pagamento parcial"
              : "A repassar";
  const totalLabel = total !== null && total < 0 ? "Total a compensar" : "Saldo a repassar";
  const totalText = total === null ? "VALOR EM APURAÇÃO" : money(Math.abs(total));
  const feeTitle = "Stayo" + (pct === null ? "" : " · " + rate(pct));
  let y = 243;
  function pair(label: string, value: number | null, strong = false, minus = false) {
    text(label, m, y, 11, strong ? bold : body, strong ? ink : muted, false, cw - 155);
    text(
      (minus && value ? "– " : "") + money(value),
      end,
      y,
      11,
      strong ? bold : body,
      strong ? ink : muted,
      true,
      150,
    );
    y += 22;
  }
  function calculation() {
    pair("Total das hospedagens", section.net, true);
    pair(feeTitle, section.stayo, false, true);
    pair("Despesas", section.expenses, false, true);
    y += 5;
    rect(y, 55, mint);
    text(totalLabel, m + 14, y + 17, 15, bold, green, false, cw - 282);
    text(
      totalText,
      end - 14,
      y + (total === null ? 17 : 11),
      total === null ? 15 : 23,
      bold,
      green,
      true,
      256,
    );
    y += 66;
  }
  calculation();
  const receivedX = received && received > 0 ? 18 : 0;
  if (receivedX) icon("cash", m, y - 1);
  text("Já recebido   " + money(received), m + receivedX, y, 9.8, body, muted, false, 190);
  text(
    state +
      (open && (received || open < 0) && !section.historical
        ? "   ·   " + (open > 0 ? "Em aberto  " : "") + money(Math.abs(open))
        : ""),
    end,
    y,
    9.8,
    bold,
    paidInFull ? success : navy,
    true,
    cw - 208,
  );
  y += 31;
  // Desenhos vetoriais em vez de emojis para impressão com as fontes do PDF.
  function icon(kind: "clock" | "cash" | "paid", x: number, top: number) {
    const page = sheet.page;
    const cy = h - top - 6;
    const stroke = (x1: number, y1: number, x2: number, y2: number, color = muted) =>
      page.drawLine({
        start: { x: x + x1, y: cy + y1 },
        end: { x: x + x2, y: cy + y2 },
        color,
        thickness: 1.15,
      });
    if (kind === "cash") {
      page.drawRectangle({
        x,
        y: cy - 4,
        width: 13,
        height: 8,
        borderColor: success,
        borderWidth: 1,
        color: mint,
      });
      page.drawCircle({ x: x + 6.5, y: cy, size: 3.2, color: success });
      text("$", x + 6.5 - bold.widthOfTextAtSize("$", 5.3) / 2, top + 2.8, 5.3, bold, rgb(1, 1, 1));
    } else if (kind === "paid") {
      page.drawCircle({ x: x + 6, y: cy, size: 5.7, color: success });
      stroke(3, 0, 5, -2, rgb(1, 1, 1));
      stroke(5, -2, 9, 2, rgb(1, 1, 1));
    } else {
      page.drawCircle({ x: x + 6, y: cy, size: 5, borderColor: muted, borderWidth: 1 });
      stroke(6, 3, 6, 0);
      stroke(6, 0, 8, -1.5);
    }
  }
  function channel(label: string, x: number, top: number, width: number) {
    const air = label === "Airbnb",
      direct = label === "Direta";
    if (air || direct) {
      sheet.page.drawSvgPath(
        air ? airbnbPath : "M1 11 L12 1 L23 11 M4 9 V22 H20 V9 M10 22 V14 H14 V22",
        {
          x,
          y: h - top + 1,
          scale: 0.53,
          ...(air ? { color: rgb(0.91, 0.25, 0.34) } : { borderColor: green, borderWidth: 2 }),
        },
      );
    }
    const dx = air || direct ? 16 : 0;
    text(label, x + dx, top, 9.6, body, ink, false, width - dx);
  }
  const right = [end - 184, end - 100, end - 6] as const;
  const widths = [81, 80, 91] as const;
  const heading = (label: string, p: number) => label + (pct === null ? "" : " " + rate(p));
  const more = rows.some((r) => r.item);
  function tableHeader(continued = false) {
    if (continued) {
      sheet.header();
      text(safeProperty, m, 99, 13, bold, navy, false, cw - 170);
      text(period, end, 100, 11, body, muted, true, 160);
      y = 130;
    }
    text(
      continued ? "Reservas · continuação" : more ? "Reservas e extras" : "Reservas",
      m,
      y,
      16,
      bold,
      navy,
    );
    text(summary, end, y + 4, 10.3, body, muted, true, 245);
    y += 30;
    rect(y, 26, soft);
    text("Reserva / Doc.", m + 7, y + 7, 9.3, bold, muted);
    text("Estadia", m + 108, y + 7, 9.3, bold, muted);
    text(more ? "Canal ou extra" : "Canal", m + 184, y + 7, 9.3, bold, muted, false, 71);
    const labels = [
      "Hosp. líquida",
      heading("Stayo", pct ?? 0),
      heading("Proprietário", 100 - (pct ?? 0)),
    ];
    labels.forEach((label, i) => text(label, right[i]!, y + 7, 9.3, bold, muted, true, widths[i]!));
    y += 26;
  }
  function amounts(row: Pick<Row, "net" | "stayo" | "owner">, top: number, total = false) {
    [row.net, row.stayo, row.owner].forEach((value, i) =>
      text(
        money(value),
        right[i]!,
        top,
        10.15,
        total || i === 2 ? bold : body,
        i === 2 ? green : ink,
        true,
        widths[i]!,
      ),
    );
  }
  function status(row: Row, top: number) {
    const label = receipt(row, paid);
    const x = right[2] - bold.widthOfTextAtSize(label, 8.65);
    const known = row.received !== null && row.received > 0 && label !== "—";
    if (known) icon(label === "Pago" ? "paid" : "cash", x - 17, top - 1);
    else if (label === "A repassar") icon("clock", x - 16, top - 1);
    text(label, right[2], top, 8.65, bold, known ? success : muted, true, 88);
  }
  const notes = [
    section.scenario
      ? "Estimativa com taxa de canal zero nas reservas diretas. Valor a confirmar."
      : "",
    differs
      ? "A plataforma transferiu um valor diferente da parcela contratual. Essa diferença não altera o saldo da Stayo."
      : "",
    paid > 0 ? "Os repasses da Stayo são registrados no mês, sem distribuição por reserva." : "",
  ].flatMap((s) => (s ? lines(s, cw, 9) : []));
  const tail = 32 + 70 + notes.length * 13;
  if (!rows.length) {
    text(
      section.unavailable ? "Reservas em apuração." : "Sem reservas no período.",
      m + 7,
      y + 13,
      11,
      body,
      muted,
    );
    y += 42;
  }
  for (const [index, row] of rows.entries()) {
    const details = [
      row.received !== null && row.received > 0
        ? money(row.received) +
          " já recebidos " +
          (row.automatic && !["Direta", "Outro", "—"].includes(row.channel)
            ? "via " + row.channel
            : "diretamente")
        : "",
      row.note,
    ]
      .filter(Boolean)
      .join("  ·  ");
    const extra = lines(details, cw - 14, 9.3);
    const rowHeight = 44 + extra.length * 12;
    const last = index === rows.length - 1;
    if (rowHeight > bottom - 186 - (last ? tail : 0))
      throw new Error("Encurte a observação desta reserva antes de gerar o relatório.");
    if (y + (index === 0 ? 56 : 0) + rowHeight + (last ? tail : 0) > bottom) {
      if (index === 0) text("Reservas na página 3.", m, y + 10, 10, body, muted);
      else if (y + 17 < bottom)
        text("Continua na próxima página de reservas.", end, y + 4, 8, body, muted, true);
      tableHeader(true);
    } else if (index === 0) tableHeader();
    const top = y + 7,
      second = y + 23;
    text(row.code || "—", m + 7, top, 10, bold, ink, false, 95);
    text(row.documentLabel, m + 7, second, 9, body, muted, false, 95);
    text(
      !row.item && row.nights === null ? "—" : row.stay || "—",
      m + 108,
      top,
      9.7,
      body,
      ink,
      false,
      73,
    );
    if (!row.item)
      text(
        row.nights === null ? "—" : plural(row.nights, "noite"),
        m + 108,
        second,
        9,
        body,
        muted,
      );
    channel(row.label, m + 184, top, 71);
    if (row.item && row.channel !== "Outro") channel(row.channel, m + 184, second, 71);
    amounts(row, top);
    if (pct === null && row.pct !== null)
      text(rate(row.pct), right[1], second, 9, body, muted, true, 64);
    status(row, second);
    extra.forEach((s, i) => text(s, m + 7, y + 37 + i * 12, 9.3, body, muted));
    y += rowHeight;
    line(y);
  }
  if (rows.length) {
    text("Total", m + 7, y + 9, 11, bold, navy);
    amounts(section, y + 9, true);
    y += 32;
  }
  for (const s of notes) {
    text(s, m, y, 9, body, muted);
    y += 13;
  }
  line(y + 9);
  const legend = [
    [m, "clock", "A repassar", "Sem pagamento registrado."],
    [m + 175, "cash", "Recebido", "Adiantamento ou repasse confirmado."],
    [m + 380, "paid", "Pago", "Repasse integral recebido."],
  ] as const;
  for (const [x, kind, label, description] of legend) {
    icon(kind, x, y + 24);
    text(label, x + 18, y + 24, 9.7, bold, kind === "clock" ? muted : success);
    text(description, x, y + 40, 8.6, body, muted);
  }

  function detailHeader() {
    sheet.header(true);
    text(safeProperty, m, 104, 17, bold, navy, false, cw - 168);
    text(period, end, 108, 11, body, muted, true, 160);
    text(safeOwner, m, 129, 11, body, muted, false, cw);
    line(153);
    y = 172;
  }
  detailHeader();
  calculation();
  const canIssueReceipt =
    !!month.signature && !section.partial && !section.historical && paid > 0 && open !== null;
  text(
    canIssueReceipt
      ? "Recibo de repasse"
      : !month.signature && paid > 0
        ? "Prévia do recibo"
        : "Situação do repasse",
    m,
    y + 7,
    15,
    bold,
    navy,
  );
  text(state, end, y + 9, 11, bold, paidInFull ? success : muted, true, 190);
  y += 41;
  pair("Recebido diretamente nas reservas", platform);
  pair("Repassado pela Stayo", paid);
  pair(
    open !== null && open < 0
      ? "A compensar"
      : section.historical
        ? "Em aberto no fechamento"
        : "Em aberto",
    open === null ? null : Math.abs(open),
    true,
  );
  if (differs) {
    text(
      "A diferença do repasse automático da plataforma não altera o valor em aberto com a Stayo.",
      m,
      y,
      9,
      body,
      muted,
    );
    y += 16;
  }
  const note = section.historical
    ? "Posição no fechamento. Os pagamentos posteriores não fazem parte desta versão."
    : !paid && !platform && open !== null && open > 0
      ? "O recibo será emitido após a confirmação do repasse pela Stayo."
      : !month.signature || section.partial || open === null
        ? "Documento para conferência. Esta via não comprova quitação."
        : canIssueReceipt
          ? "A Stayo Gramado registra o repasse de " +
            money(paid) +
            " ao proprietário referente a " +
            period.toLowerCase() +
            "."
          : platform
            ? "Os créditos diretos estão registrados nas reservas. Não houve transferência pela Stayo."
            : "Nenhum pagamento registrado para este período.";
  for (const s of lines(note, cw, 9.7)) {
    text(s, m, y + 3, 9.7, body, muted);
    y += 14;
  }
  if (month.signature) {
    const sign = month.signature.scaleToFit(115, 33);
    sheet.page.drawImage(month.signature, { x: m, y: h - y - 9 - sign.height, ...sign });
    text("Stayo Gramado", m + sign.width + 11, y + 19, 9, bold, muted);
    y += 45;
  }
  y += 12;
  type Entry = { date: string; label: string; amount: number; references?: number[] };
  function ledger(label: string, items: Entry[], total: number, empty: string) {
    function head(continued = false) {
      line(y);
      text(label + (continued ? " · continuação" : ""), m, y + 12, 13, bold, navy, false, cw - 153);
      text(money(total), end, y + 12, 12, bold, navy, true, 146);
      y += 38;
      if (!items.length) return;
      rect(y, 21, soft);
      text("Data", m + 7, y + 5, 9, bold, muted);
      text("Descrição", m + 99, y + 5, 9, bold, muted);
      text("Valor", end - 7, y + 5, 9, bold, muted, true);
      y += 21;
    }
    if (y + 86 > bottom) detailHeader();
    head();
    if (!items.length) {
      text(total ? "Detalhamento indisponível nesta versão." : empty, m, y, 10, body, muted);
      y += 21;
    }
    for (const item of items) {
      const date = /^\d{4}-\d{2}-\d{2}$/.test(item.date)
        ? item.date.split("-").reverse().join("/")
        : "—";
      const note = item.references?.length
        ? "  ·  " + (item.references.length > 1 ? "Anexos " : "Anexo ") + item.references.join(", ")
        : "";
      const list = lines(item.label + note, cw - 236, 10);
      const height = 24 + Math.max(0, list.length - 1) * 13;
      if (y + height > bottom) {
        detailHeader();
        head(true);
      }
      text(date, m + 7, y + 6, 10, body, muted);
      list.forEach((v, i) => text(v, m + 99, y + 6 + i * 13, 10, body, ink));
      text(money(item.amount), end - 7, y + 6, 10, bold, ink, true, 122);
      y += height;
      line(y);
    }
    y += 11;
  }
  if (paid) ledger("Repasses da Stayo", section.transferRows, paid, "Sem repasses no período.");
  ledger(
    "Despesas do imóvel",
    section.expenseRows,
    section.expenses,
    "Nenhuma despesa descontada neste mês.",
  );
}
