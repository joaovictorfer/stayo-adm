import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFPage } from "pdf-lib";
import logoAsset from "../../assets/stayo-logo-white.png.asset.json";
import bodyAsset from "../../assets/payout-figtree.ttf.asset.json";
import headingAsset from "../../assets/payout-outfit.ttf.asset.json";
import { reportSchema, type ClosedReport } from "../payout-month-document";
import { airbnbPath, type PayoutPdfPalette } from "./payout-pdf";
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
const money = (cents: number) =>
  ((cents === 0 ? 0 : cents) / 100).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const date = (iso: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split("-").reverse().join("/") : "—";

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

/** Render only the approved projection. No booking or current contract lookup, including on reprint. */
export async function generateClosedReportPdf(
  input: ClosedReport,
  palette: PayoutPdfPalette,
  assets: Assets,
) {
  const report = reportSchema.parse(input);
  const sum = totals(report);
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const body = await doc.embedFont(assets.body ?? StandardFonts.Helvetica, { subset: true });
  const heading = await doc.embedFont(assets.heading ?? StandardFonts.HelveticaBold, {
    subset: true,
  });
  const logo = await doc.embedPng(assets.logo);
  const signature =
    assets.signature.mime === "image/png"
      ? await doc.embedPng(assets.signature.bytes)
      : await doc.embedJpg(assets.signature.bytes);
  const cover = assets.cover ? await doc.embedJpg(assets.cover) : null;
  const navy = rgb(...palette.navy),
    ink = rgb(...palette.ink),
    muted = rgb(...palette.muted);
  const soft = rgb(...palette.soft),
    white = rgb(...palette.onSolid),
    green = rgb(...(palette.success ?? palette.navy));
  const [width, height] = PageSizes.A4;
  const margin = 30,
    end = width - margin,
    content = end - margin;
  const month = new Date(report.month + "-01T12:00:00Z").toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const issued = new Date(report.closedAt).toLocaleDateString("pt-BR", {
    timeZone: "America/Sao_Paulo",
  });
  const version = report.preliminary ? "Prévia parcial" : "Versão " + report.version;
  const status = report.preliminary
    ? "Saldo em conferência"
    : report.balance < 0
      ? "A compensar"
      : report.balance === 0
        ? "Sem saldo"
        : "Saldo a repassar";
  const amount = report.preliminary ? "—" : "R$ " + money(Math.abs(report.balance));
  const property = report.property.trim().replace(/\s+/g, " ");
  doc.setTitle([property, month, version].join(" · "));
  doc.setCreationDate(new Date(report.closedAt));
  doc.setModificationDate(new Date(report.closedAt));
  let page: PDFPage;
  let y = 0;
  const rect = (x: number, top: number, w: number, h: number, color = soft) =>
    page.drawRectangle({ x, y: height - top - h, width: w, height: h, color });
  const label = (
    value: string,
    x: number,
    top: number,
    size: number,
    max: number,
    font = body,
    color = ink,
    right = false,
  ) => {
    const actual = Math.min(size, max / Math.max(0.001, font.widthOfTextAtSize(value, 1)));
    if (actual < 6) throw new Error("O texto ou valor excede o espaço do demonstrativo.");
    page.drawText(value, {
      x: right ? x - font.widthOfTextAtSize(value, actual) : x,
      y: height - top - actual,
      size: actual,
      font,
      color,
    });
  };
  const numeric = (value: string, x: number, top: number, size = 10, font = body, color = ink) =>
    label(value, x, top, size, 74, font, color, true);
  const columns = [224, 306, 388, 470, end - 9];
  const header = (first: boolean) => {
    page = doc.addPage(PageSizes.A4);
    rect(0, 0, width, 56, navy);
    const mark = logo.scaleToFit(66, 38);
    page.drawImage(logo, { x: margin, y: height - 28 - mark.height / 2, ...mark });
    label("Demonstrativo de repasse", margin + 84, 17, 15, 237, heading, white);
    label(version, end, 12, 11, 155, heading, white, true);
    label(
      (report.preliminary ? "Emitida em " : "Fechamento em ") + issued,
      end,
      29,
      9,
      158,
      body,
      white,
      true,
    );
    const photo = first && cover;
    const titleWidth = content - (photo ? 122 : 0);
    y = first ? 76 : 68;
    const titleSize = first ? 21 : 14;
    let title = "";
    for (const char of property) {
      if (heading.widthOfTextAtSize(title + char, titleSize) > titleWidth) {
        label(title, margin, y, titleSize, titleWidth, heading, navy);
        y += titleSize + 3;
        title = "";
      }
      title += char;
    }
    label(title, margin, y, titleSize, titleWidth, heading, navy);
    y += titleSize + 6;
    label(month.charAt(0).toUpperCase() + month.slice(1), margin, y, 11, titleWidth, body, muted);
    if (photo) page.drawImage(photo, { x: end - 102, y: height - 132, width: 102, height: 64 });
    y += first ? 41 : 27;
    if (first) {
      rect(margin, y, content, 58);
      label("Cota do proprietário", margin + 14, y + 9, 10, 180, body, muted);
      label("R$ " + money(sum.share), margin + 14, y + 24, 17, 220, heading, navy);
      label(status, end - 14, y + 9, 10, 210, body, muted, true);
      label(amount, end - 14, y + 24, 17, 220, heading, navy, true);
      y += 77;
    }
    if (y > 470) throw new Error("Nome do imóvel muito longo para o demonstrativo.");
    label(
      report.preliminary ? "Prévia parcial · valores sujeitos a conferência" : "Lançamentos do mês",
      margin,
      y,
      12,
      356,
      heading,
      navy,
    );
    label("Valores em R$", end, y + 2, 9, 120, body, muted, true);
    y += 22;
    rect(margin, y, content, 24, navy);
    label("Origem e período", margin + 9, y + 7, 9, 108, heading, white);
    ["Líquido", "Stayo", "Proprietário", "Recebido", "Restante"].forEach((v, i) =>
      numeric(v, columns[i]!, y + 7, 9, heading, white),
    );
    y += 24;
  };
  const values = (row: typeof sum, top: number, total: boolean) => {
    [row.net, row.fee, row.share, row.received, row.share - row.received].forEach((c, i) => {
      numeric(
        money(c),
        columns[i]!,
        top,
        10,
        total || i === 2 ? heading : body,
        i === 3 && c > 0 ? green : navy,
      );
    });
  };
  header(true);
  const bottom = height - 62,
    rowHeight = 38,
    summaryHeight = 219;
  report.lines.forEach((r, i) => {
    if (y + rowHeight + (i === report.lines.length - 1 ? summaryHeight : 0) > bottom) header(false);
    const airbnb = r.channel === "airbnb";
    const code = /^RSV-\d{1,9}$/.test(r.code) && r.channel !== "no_show" ? r.code : "";
    if (airbnb)
      page.drawSvgPath(airbnbPath, {
        x: margin + 8,
        y: height - y - 7,
        scale: 0.46,
        color: rgb(...palette.coral),
      });
    label(
      channels.get(r.channel) ?? "Outro",
      margin + (airbnb ? 23 : 8),
      y + 7,
      9.5,
      code ? (airbnb ? 44 : 59) : 101,
      heading,
      navy,
    );
    if (code) label(code, margin + 116, y + 8, 7.5, 46, body, muted, true);
    const dates =
      date(r.arrival) + (r.departure && r.departure !== r.arrival ? " a " + date(r.departure) : "");
    label(dates, margin + 8, y + 21, 8.5, 107, body, muted);
    values(r, y + 8, false);
    if (r.received > 0)
      numeric(r.received === r.share ? "Integral" : "Parcial", columns[3]!, y + 21, 8, body, green);
    numeric(
      r.pct.toLocaleString("pt-BR", { maximumFractionDigits: 4 }) + "%",
      columns[1]!,
      y + 21,
      8,
      body,
      muted,
    );
    rect(margin, y + rowHeight - 0.6, content, 0.6, rgb(...palette.border));
    y += rowHeight;
  });
  rect(margin, y, content, 29);
  label("Total", margin + 8, y + 8, 10, 112, heading, navy);
  values(sum, y + 8, true);
  y += 39;
  label(
    "Recebido indica o valor já creditado ao proprietário por lançamento.",
    margin,
    y,
    9,
    content,
    body,
    muted,
  );
  y += 28;
  label("Resumo do mês", margin, y, 13, 180, heading, navy);
  y += 24;
  for (const [name, value] of [
    ["Cota do proprietário", sum.share],
    ["Já recebido nas reservas", -sum.received],
    ["Repasses já feitos pela Stayo", -report.transfers],
    ["Despesas do proprietário", -report.expenses],
  ] as const) {
    label(name, margin, y, 10, 215, body, ink);
    label("R$ " + money(value), margin + 322, y, 10, 111, body, navy, true);
    y += 18;
  }
  const sign = signature.scaleToFit(131, 51);
  page!.drawImage(signature, { x: end - 77 - sign.width / 2, y: height - y + 27, ...sign });
  rect(end - 154, y - 18, 154, 0.6, rgb(...palette.border));
  label("Stayo Gramado", end - 43, y - 12, 9, 105, heading, navy, true);
  rect(margin, y, content, 32, navy);
  label(status, margin + 10, y + 9, 11, 241, heading, white);
  label(amount, end - 10, y + 8, 12, 230, heading, white, true);
  y += 42;
  if (report.preliminary || report.balance < 0)
    label(
      report.preliminary
        ? "Esta prévia não comprova fechamento ou pagamento."
        : "As deduções superam a cota do mês. A diferença fica a compensar.",
      margin,
      y,
      9,
      content,
      body,
      muted,
    );
  const pages = doc.getPages();
  pages.forEach((item, i) => {
    page = item;
    rect(margin, height - 46, content, 0.75, rgb(...palette.border));
    label(month + "   /   " + version, margin, height - 35, 9, 300, body, muted);
    label(i + 1 + " / " + pages.length, end, height - 35, 9, 90, heading, navy, true);
  });
  return doc.save();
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
): Promise<void> {
  const [{ printPalette }, logo, body, heading, signature, cover] = await Promise.all([
    import("./payout-download"),
    bytes(logoAsset.url),
    bytes(bodyAsset.url),
    bytes(headingAsset.url),
    loadDefaultPayoutSignature(),
    coverUrl ? coverJpeg(coverUrl).catch(() => undefined) : undefined,
  ]);
  const pdf = await generateClosedReportPdf(report, printPalette(), {
    logo,
    body,
    heading,
    signature,
    ...(cover ? { cover } : {}),
  });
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
