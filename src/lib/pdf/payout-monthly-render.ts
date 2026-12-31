import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { drawMonthlyLayout } from "./payout-monthly-layout";
import type { PayoutPdfInput } from "./payout-pdf";
import { ownerText, type OwnerSection } from "./payout-monthly-data";

type Branding = Pick<PayoutPdfInput, "palette" | "issuedAt" | "assets" | "previewLabel"> & {
  signature?: Pick<NonNullable<PayoutPdfInput["signature"]>, "mime" | "bytes">;
};
type Report = {
  property: string;
  period: string;
  owner?: string | null | undefined;
  section: OwnerSection;
  version?: string;
  closed?: string;
  hideBalance?: boolean;
};
const money = (value: number | null) =>
  value === null
    ? "—"
    : (value / 100)
        .toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
        .replace(/\s/g, " ");
const rate = (value: number) => value.toLocaleString("pt-BR", { maximumFractionDigits: 6 }) + "%";

export async function renderMonthlyReport(input: Branding, report: Report) {
  const { section } = report;
  const partial = section.partial;
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  // No mensal o subconjunto do fontkit pode perder glifos (inclusive algarismos) na impressão.
  const body = await doc.embedFont(input.assets?.bodyFont ?? StandardFonts.Helvetica, {
    subset: false,
  });
  const bold = await doc.embedFont(input.assets?.headingFont ?? StandardFonts.HelveticaBold, {
    subset: false,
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
  let page: PDFPage;
  let detailPosition = 1;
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
  function header(detail = false) {
    // Mesmo nos meses longos, o detalhamento começa na segunda página.
    page = detail ? doc.insertPage(detailPosition++, [w, h]) : doc.addPage([w, h]);
    rect(0, 85, navy, 0, w);
    if (logo) {
      const d = logo.scaleToFit(82, 59);
      page.drawImage(logo, { x: m + (82 - d.width) / 2, y: h - 42.5 - d.height / 2, ...d });
    }
    const x = logo ? m + 102 : m;
    text(
      detail ? "Detalhamento do repasse" : "Relatório de repasse",
      x,
      29,
      18,
      bold,
      onSolid,
      false,
      end - x - 151,
    );

    const label = [
      report.version,
      ownerText(input.previewLabel) || (!signature ? "PRÉVIA" : ""),
      partial ? "PARCIAL" : "",
    ]
      .filter(Boolean)
      .join(" / ");
    if (label) text(label, end, report.closed ? 24 : 34, 9.5, bold, onSolid, true, 147);
    if (report.closed) text(report.closed, end, 42, 9, body, onSolid, true, 147);
  }
  doc.setTitle([report.property, report.period, report.version].filter(Boolean).join(" · "));
  const cover = input.assets?.cover
    ? await doc.embedJpg(input.assets.cover).catch(() => null)
    : null;
  header();
  drawMonthlyLayout(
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
      cover,
      signature,
      hideBalance: !!report.hideBalance,
    },
  );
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
        (!signature
          ? "Prévia sem assinatura ou quitação."
          : section.historical
            ? "Posição na data do fechamento."
            : "Stayo Gramado   ·   " + report.period),
      m,
      h - 33,
      9,
      body,
      muted,
      false,
      cw - 60,
    );
    text(i + 1 + " / " + pages.length, end, h - 33, 9, bold, muted, true);
  });
  return doc.save();
}
