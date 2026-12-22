import type { PDFFont } from "pdf-lib";
import { formatBrasiliaDate, formatCalendarDate } from "../local-date";
import { formatMoneyText } from "../money-input";
import {
  itemsSchema,
  kindLabel,
  monthSchema,
  statementTotals,
  type StatementItem,
} from "./statement-contract";

const money = (cents: number) => (cents < 0 ? "-R$ " : "R$ ") + formatMoneyText(Math.abs(cents));

// Mede inclusive palavras sem espaços antes de reservar a linha inteira na página.
function wrap(text: string, font: PDFFont, width: number) {
  const lines: string[] = [];
  let line = "";
  for (const letter of text) {
    if (font.widthOfTextAtSize(line + letter, 10) > width) {
      const space = line.lastIndexOf(" ");
      const cut = space > 0 ? space : line.length;
      lines.push(line.slice(0, cut));
      line = line.slice(cut).trimStart();
    }
    line = line ? line + letter : letter.trimStart();
  }
  if (line) lines.push(line);
  return lines;
}

// O chamador verifica a publicação e o CPF. A única fonte do PDF é a versão
// aprovada do mês. Não consultar reservas vivas nem anexar recibos privados.
export async function renderStatement(
  label: string,
  month: string,
  publishedAt: string,
  items: StatementItem[],
): Promise<Uint8Array> {
  const date = formatBrasiliaDate(publishedAt, "");
  if (
    !date ||
    !/^[A-Z]{2,6}-[A-Z0-9]{1,8}$/.test(label) ||
    !monthSchema.safeParse(month).success ||
    !items.length
  )
    throw Error("Demonstrativo indisponível.");
  items = itemsSchema.parse(items);
  if (items.some((item) => item.kind === "pending")) throw Error("Conciliação pendente.");
  const totals = statementTotals(items);
  const forecastOnly = items.every((item) => item.kind === "forecast");
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setTitle("Demonstrativo mensal");
  const body = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const navy = rgb(0.02, 0.17, 0.26);
  const green = rgb(0.14, 0.3, 0.28);
  const light = rgb(0.91, 0.95, 0.94);
  const muted = rgb(0.3, 0.38, 0.42);
  const white = rgb(1, 1, 1);
  const left = 44;
  const right = 551;
  const detail = left + 86;
  const period = month.slice(5) + "/" + month.slice(0, 4);

  function newPage() {
    const page = doc.addPage([595.28, 841.89]);
    function line(text: string, x: number, y: number, size: number, color = navy, font = body) {
      const start = x === right ? x - font.widthOfTextAtSize(text, size) : x;
      page.drawText(text, { x: start, y, size, color, font });
    }
    function rule(y: number) {
      page.drawLine({ start: { x: left, y }, end: { x: right, y }, color: light });
    }
    page.drawRectangle({ x: 0, y: 740, width: page.getWidth(), height: 102, color: navy });
    line("PORTAL DO PROPRIETÁRIO", left, 803, 10, light, bold);
    line("Imóvel " + label, right, 803, 11, light, bold);
    line("Demonstrativo mensal", left, 765, 23, white, bold);
    line(period, right, 765, 18, white, bold);
    line("Publicado em " + date, left, 709, 10, muted);
    line("Competência pelo mês de entrada da reserva", right, 709, 10, muted);
    return { page, line, rule };
  }

  let current = newPage();
  const summary: [string, number][] = [
    ["Ganhos apurados", totals.earning],
    ["Descontos", totals.deduction],
    ["Já recebido diretamente da Airbnb", totals.airbnb],
    ["Já repassado pela Stayo", totals.transfer],
  ];
  if (totals.outside) summary.push(["Já recebido fora da plataforma", totals.outside]);
  if (forecastOnly) {
    current.line("Previsão de ganhos", left, 663, 13, green, bold);
    current.line(
      "Esta versão contém somente estimativas. Os pagamentos e o saldo do mês",
      left,
      632,
      11,
      muted,
    );
    current.line("ainda precisam de conferência.", left, 613, 11, muted);
  } else
    summary.forEach(([name, amount], i) => {
      const y = 663 - (summary.length > 4 ? 21 : 27) * i;
      current.line(name, left, y, 12);
      current.line(money(amount), right, y, 12, navy, bold);
    });
  current.page.drawRectangle({
    x: left - 10,
    y: 515,
    width: right - left + 20,
    height: 50,
    color: light,
  });
  current.line(
    forecastOnly ? "Saldo do mês" : totals.balance < 0 ? "Saldo a compensar" : "Saldo a repassar",
    left,
    535,
    14,
    green,
    bold,
  );
  current.line(forecastOnly ? "Em apuração" : money(totals.balance), right, 534, 16, green, bold);
  current.line("Ganhos previstos, fora do saldo", left, 490, 12, muted);
  current.line(money(totals.forecast), right, 490, 12, muted, bold);

  function heading(y: number) {
    current.line("DATA", left, y, 9, green, bold);
    current.line("LANÇAMENTOS APROVADOS", detail, y, 9, green, bold);
    current.line("VALOR", right, y, 9, green, bold);
    current.rule(y - 10);
    return y - 30;
  }
  let y = heading(448);
  for (const item of items) {
    const lines = wrap(item.label, body, 275);
    const height = 31 + lines.length * 14;
    if (y - height < 72) {
      current = newPage();
      y = heading(670);
    }
    current.line(formatCalendarDate(item.date), left, y, 10);
    current.line(kindLabel[item.kind], detail, y, 11, navy, bold);
    current.line(money(item.amount), right, y, 11, navy, bold);
    lines.forEach((text, i) => current.line(text, detail, y - 15 - 14 * i, 10, muted));
    y -= height;
    current.rule(y + 19);
  }
  doc.getPages().forEach((page, i, pages) => {
    const options = { size: 9, color: muted, font: body };
    page.drawText("A Stayo reúne o saldo do mês em um único repasse.", {
      ...options,
      x: left,
      y: 60,
    });
    page.drawText("O demonstrativo não efetua nem comprova pagamentos.", {
      ...options,
      x: left,
      y: 45,
    });
    const number = i + 1 + " / " + pages.length;
    page.drawText(number, { ...options, x: right - body.widthOfTextAtSize(number, 9), y: 45 });
  });
  return doc.save();
}
