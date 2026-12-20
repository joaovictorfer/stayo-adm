import { z } from "zod";
import { formatBrasiliaDate } from "../local-date";

// Só recebe uma publicação cuja vigência, titularidade e autorização o servidor
// já conferiu. O documento não consulta a operação nem refaz o fechamento.
const publication = z.object({
  implementationId: z.string().uuid(),
  code: z.string().regex(/^IMP-[0-9]{5}$/),
  publishedAt: z.string().datetime(),
  months: z.array(z.unknown()),
});
const period = z.object({ competence: z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/) });
const cents = z.number().int().safe();
const amount = cents.nonnegative();
const closedMonth = period.extend({
  total: amount,
  ownerTotal: amount,
  airbnbReceived: amount,
  expenses: amount,
  transferred: amount,
  closingAmount: cents,
  balance: cents,
  // A leitura PostgREST de totais não projeta nenhuma linha de hóspede.
  reservations: z
    .array(
      z.object({
        checkin: z.string().date(),
        identityPending: z.literal(false).optional(),
        total: amount,
        stayo: amount,
        owner: amount,
      }),
    )
    .optional(),
});
type Totals = Omit<z.infer<typeof closedMonth>, "reservations">;

function readPublication(snapshot: unknown, implementationId: string, code: string) {
  const result = publication.safeParse(snapshot);
  if (
    !result.success ||
    result.data.implementationId !== implementationId ||
    result.data.code !== code
  )
    return null;
  const seen = new Set<string>();
  const months = new Map<string, Totals>();
  for (const raw of result.data.months) {
    const key = period.safeParse(raw);
    if (!key.success) continue;
    const { competence } = key.data;
    // Uma segunda versão do mesmo mês torna a seleção ambígua, mesmo incompleta.
    if (seen.has(competence)) {
      months.delete(competence);
      continue;
    }
    seen.add(competence);
    const month = closedMonth.safeParse(raw);
    if (!month.success) continue;
    const { reservations, ...totals } = month.data;
    if (reservations?.some((r) => r.checkin.slice(0, 7) !== competence)) continue;
    months.set(competence, totals);
  }
  return { months, date: formatBrasiliaDate(result.data.publishedAt) };
}

export function publishedMonths(
  snapshot: unknown,
  implementationId: string,
  code: string,
): string[] {
  const report = readPublication(snapshot, implementationId, code);
  return report ? [...report.months.keys()].sort().reverse() : [];
}

function money(value: number) {
  // Preserva os centavos também quando o total não cabe com precisão em reais.
  const digits = String(Math.abs(value)).padStart(3, "0");
  const reais = Number(digits.slice(0, -2)).toLocaleString("pt-BR");
  return `${value < 0 ? "-" : ""}R$ ${reais},${digits.slice(-2)}`;
}

export async function renderPublishedMonth(
  snapshot: unknown,
  implementationId: string,
  code: string,
  competence: string,
): Promise<Uint8Array> {
  const report = readPublication(snapshot, implementationId, code);
  const month = report?.months.get(competence);
  if (!report || !month) throw new Error("Relatório indisponível.");

  // A publicação só contém a base líquida de hospedagem, sem o bruto original.
  const rows: [string, number][] = [
    ["Valor líquido da hospedagem", month.total],
    ["Total do proprietário nas reservas", month.ownerTotal],
    ["Recebimento direto via Airbnb", month.airbnbReceived],
    ["Despesas do proprietário", month.expenses],
    ["Valor apurado antes dos repasses", month.closingAmount],
    ["Repasses registrados pela STAYO", month.transferred],
  ];
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setTitle("Resumo mensal de repasse");
  const page = doc.addPage([595.28, 841.89]);
  const body = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const navy = rgb(0.02, 0.17, 0.26);
  const green = rgb(0.14, 0.3, 0.28);
  const light = rgb(0.91, 0.95, 0.94);
  const muted = rgb(0.3, 0.38, 0.42);
  const white = rgb(1, 1, 1);
  const left = 44;
  const width = page.getWidth() - 2 * left;
  function line(text: string, y: number, size: number, color = navy, font = body, right = false) {
    const x = right ? left + width - font.widthOfTextAtSize(text, size) : left;
    page.drawText(text, { x, y, size, color, font });
  }
  page.drawRectangle({ x: 0, y: 706, width: page.getWidth(), height: 136, color: navy });
  line("PORTAL DO PROPRIETÁRIO", 791, 10, light, bold);
  line("Resumo mensal de repasse", 744, 25, white, bold);
  line(competence.slice(5) + "/" + competence.slice(0, 4), 744, 20, white, bold, true);
  line("Imóvel " + code, 669, 12, navy, bold);
  line("Referência do relatório em " + report.date, 669, 11, muted, body, true);

  line("COMPOSIÇÃO DO REPASSE", 608, 10, green, bold);
  rows.forEach(([label, value], i) => {
    const y = 566 - i * 45;
    line(label, y, 12);
    line(money(value), y, 12, navy, bold, true);
    page.drawLine({
      start: { x: left, y: y - 14 },
      end: { x: left + width, y: y - 14 },
      color: light,
    });
  });
  page.drawRectangle({ x: left - 14, y: 238, width: width + 28, height: 64, color: light });
  line(month.balance < 0 ? "Saldo a compensar" : "Saldo a repassar", 264, 14, green, bold);
  line(money(month.balance), 262, 17, green, bold, true);

  line("Sobre os valores", 186, 12, navy, bold);
  line("A competência considera o mês de entrada de cada reserva.", 161, 11, muted);
  line("O valor líquido da hospedagem já desconta a limpeza e as taxas do canal.", 141, 11, muted);
  line("Os pagamentos diretos das plataformas ficam fora do repasse da STAYO.", 121, 11, muted);
  line("Este resumo reproduz os totais publicados e não comprova pagamento.", 58, 10, green);
  line("1 / 1", 58, 10, muted, body, true);
  return doc.save();
}
