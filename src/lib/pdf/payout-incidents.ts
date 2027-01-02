import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, StandardFonts, rgb, type PDFPage } from "pdf-lib";
import logo from "../../assets/stayo-logo-white.png.asset.json";
import bodyFont from "../../assets/payout-figtree.ttf.asset.json";
import headingFont from "../../assets/payout-outfit.ttf.asset.json";
import { formatCalendarDate, localISODate } from "../local-date";
import { formatBRL } from "../money";
import {
  incidentCauses,
  incidentFigures,
  incidentMatches,
  type Incident,
} from "../payout-incidents";
import { formSchema, type MonthSource } from "../payout-month-document";
import { printPalette } from "./payout-download";
import { ownerText, reportMonth } from "./payout-monthly-data";
import type { PayoutPdfPalette } from "./payout-pdf";

const titles = {
  reported: "Cancelamento a confirmar",
  request: "Pedido de reembolso",
  approved: "Reembolso autorizado",
  refund: "Reembolso",
  cancelled: "Cancelamento",
  move: "Realocação",
  support: "Atendimento",
};
const invalid = "Confira as ocorrências, as reservas e o imóvel antes de emitir a prévia.";

// Apenas dados desta reserva. A parcela prevista no lote não comprova crédito ao titular.
function ownerRows(source: MonthSource, incidents: Incident[]) {
  const parsed = formSchema.shape.incidents.safeParse(incidents);
  if (!source.core || !parsed.success || !parsed.data?.length) throw new Error(invalid);
  return parsed.data.map((i) => {
    if (!incidentMatches(i, source)) throw new Error(invalid);
    const { ownerLoss, review, balance } = incidentFigures(i);
    const lines: [string, string][] = [];
    function add(label: string, cents: number) {
      if (!Number.isSafeInteger(cents) || cents < 0) throw new Error(invalid);
      lines.push([label, formatBRL(cents / 100)]);
    }
    if (i.kind === "move") {
      if (i.movedOn) lines.push(["Data da mudança", formatCalendarDate(i.movedOn)]);
    } else {
      if (i.posted) add("Ajuste lançado pelo canal", i.posted);
      if (i.scheduled) add("Ajuste programado pelo canal", i.scheduled);
      if (i.posted || i.scheduled) {
        if (source.owner) add("Redução simulada da sua parcela", ownerLoss);
      } else if (i.requested) add("Valor solicitado pelo hóspede", i.requested);
    }
    const confirmed =
      !i.expenseId ||
      source.expenses.some(
        (e) =>
          e.id === i.expenseId &&
          e.charged_to_owner &&
          e.occurred_on.startsWith(source.month + "-") &&
          e.amount_cents === i.authorized,
      );
    if (
      source.owner &&
      confirmed &&
      balance !== null &&
      i.entitlement !== null &&
      i.received !== null
    ) {
      add("Parcela confirmada do proprietário", i.entitlement);
      add("Recebimento confirmado", i.received);
      if (i.authorized) add("Despesa autorizada", i.authorized);
      add(
        balance < 0
          ? "Diferença a conferir"
          : balance > 0
            ? "Saldo individual a repassar"
            : "Saldo individual",
        Math.abs(balance),
      );
    } else {
      if (review > 0) add("Apoio aos hóspedes · referência em análise", review);
      lines.push(
        source.owner
          ? ["Acerto da reserva", "Em conferência"]
          : ["Titular do imóvel", "Vínculo pendente"],
      );
    }
    return {
      code: i.code,
      stay: formatCalendarDate(i.arrival) + " a " + formatCalendarDate(i.departure),
      event:
        (i.cause && i.cause !== "other" ? incidentCauses[i.cause] + " · " : "") +
        titles[i.kind] +
        " · " +
        formatCalendarDate(i.date),
      lines,
    };
  });
}

type Assets = { logo: Uint8Array; bodyFont?: Uint8Array; headingFont?: Uint8Array };

export async function generateIncidentReport(
  source: MonthSource,
  incidents: Incident[],
  palette: PayoutPdfPalette,
  assets: Assets,
) {
  const rows = ownerRows(source, incidents);
  const property = ownerText(source.property);
  if (
    !property ||
    /@|\b(?:cpf|telefone|whatsapp|passaporte)\b|(?:\d[ .()-]*){10}|[\da-f]{8}-[\da-f]{4}-/i.test(
      property,
    )
  )
    throw new Error(invalid);
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setAuthor("Stayo Gramado");
  doc.setTitle("Ocorrências de hospedagem · Prévia");
  const [body, bold, mark] = await Promise.all([
    doc.embedFont(assets.bodyFont ?? StandardFonts.Helvetica),
    doc.embedFont(assets.headingFont ?? StandardFonts.HelveticaBold),
    doc.embedPng(assets.logo),
  ]);
  const navy = rgb(...palette.navy),
    muted = rgb(...palette.muted),
    ink = rgb(...palette.ink),
    white = rgb(...palette.onSolid),
    green = rgb(0.14, 0.3, 0.28);
  const w = 595.28,
    h = 841.89,
    m = 40,
    end = w - m,
    width = end - m;
  let page: PDFPage,
    y = 0;
  function text(
    value: string,
    x: number,
    at: number,
    size: number,
    font = body,
    color = ink,
    right = false,
  ) {
    const dx = right ? font.widthOfTextAtSize(value, size) : 0;
    page.drawText(value, { x: x - dx, y: at, size, font, color });
  }
  const issued = formatCalendarDate(localISODate());
  function header() {
    page = doc.addPage([w, h]);
    page.drawRectangle({ x: 0, y: h - 82, width: w, height: 82, color: navy });
    const d = mark.scaleToFit(72, 48);
    page.drawImage(mark, { x: m, y: h - 41 - d.height / 2, ...d });
    text("Ocorrências de hospedagem", m + 95, h - 38, 18, bold, white);
    text(
      source.owner ? "INFORME PRELIMINAR DO PROPRIETÁRIO" : "INFORME PRELIMINAR · USO INTERNO",
      m + 95,
      h - 56,
      9,
      body,
      white,
    );
    const size = Math.min(21, width / bold.widthOfTextAtSize(property, 1));
    if (size < 10) throw new Error("Confira o nome do imóvel para o informe.");
    text(property, m, h - 121, size, bold, navy);
    text(reportMonth(source.month) + "  ·  Mês de entrada", m, h - 141, 11, body, muted);
    text(
      "Prévia para conferência. A emissão não altera o repasse nem autoriza cobranças.",
      m,
      h - 168,
      11,
    );
    y = h - 190;
  }
  header();
  for (const row of rows) {
    // Uma reserva inteira por bloco, inclusive se houver ajuste e assistência.
    if (y - (66 + row.lines.length * 22) < 108) header();
    page!.drawRectangle({ x: m, y: y - 44, width, height: 44, color: rgb(...palette.soft) });
    text(row.code, m + 12, y - 18, 12, bold, navy);
    text(row.stay, m + 12, y - 34, 10, body, muted);
    text(row.event, end - 12, y - 26, 11, bold, green, true);
    y -= 66;
    for (const [label, amount] of row.lines) {
      text(label, m + 12, y, 11);
      text(amount, end - 12, y, 11, bold, navy, true);
      y -= 22;
    }
  }
  const pages = doc.getPages();
  pages.forEach((p, index) => {
    page = p;
    page.drawLine({
      start: { x: m, y: 88 },
      end: { x: end, y: 88 },
      thickness: 0.7,
      color: rgb(...palette.border),
    });
    text(
      "Os ajustes do canal incluem a parcela do proprietário. Não some esses valores.",
      m,
      71,
      10,
      body,
      muted,
    );
    text("As estimativas de apoio ficam fora do saldo até a aprovação.", m, 57, 10, body, muted);
    text("Emitido em " + issued, m, 31, 9, bold, green);
    text("Página " + (index + 1) + " de " + pages.length, end, 31, 9, body, muted, true);
  });
  return doc.save();
}

export async function downloadIncidentReport(
  source: MonthSource,
  incidents: Incident[],
): Promise<void> {
  const load = async (url: string) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error("Não foi possível carregar a identidade visual do informe.");
    return new Uint8Array(await r.arrayBuffer());
  };
  const [brand, body, heading] = await Promise.all([
    load(logo.url),
    load(bodyFont.url),
    load(headingFont.url),
  ]);
  const pdf = await generateIncidentReport(source, incidents, printPalette(), {
    logo: brand,
    bodyFont: body,
    headingFont: heading,
  });
  const url = URL.createObjectURL(new Blob([new Uint8Array(pdf)], { type: "application/pdf" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download =
    (source.owner ? "Stayo-Ocorrencias-" : "Stayo-Ocorrencias-INTERNO-") +
    source.property.replace(/[^\p{L}\p{N}]+/gu, "-") +
    "-" +
    source.month +
    "-Previa.pdf";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
