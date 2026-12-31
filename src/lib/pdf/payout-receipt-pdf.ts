import { degrees, PDFDocument, StandardFonts, rgb } from "pdf-lib";

/** Private receipt bytes are appended locally and never published. */
export async function validateReceiptDocument(bytes: Uint8Array, mime: string) {
  if (mime === "application/pdf") {
    const doc = await PDFDocument.load(bytes);
    if (!doc.getPageCount()) throw new Error("Comprovante sem páginas.");
  } else {
    const doc = await PDFDocument.create();
    if (mime === "image/png") await doc.embedPng(bytes);
    else await doc.embedJpg(bytes);
  }
}
export async function appendPayoutReceipts(
  report: Uint8Array,
  receipts: { name: string; mime: string; bytes: Uint8Array }[],
  ink: [number, number, number],
) {
  const doc = await PDFDocument.load(report);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const receipt of receipts) {
    if (receipt.mime === "application/pdf") {
      const source = await PDFDocument.load(receipt.bytes);
      const pages = await doc.copyPages(source, source.getPageIndices());
      pages.forEach((page) => doc.addPage(page));
    } else {
      const page = doc.addPage([595.28, 841.89]);
      page.drawText("ANEXO - COMPROVANTE DE PAGAMENTO", {
        x: 27,
        y: 800,
        size: 13,
        font,
        color: rgb(...ink),
      });
      const image =
        receipt.mime === "image/png"
          ? await doc.embedPng(receipt.bytes)
          : await doc.embedJpg(receipt.bytes);
      const size = image.scaleToFit(541, 730);
      page.drawImage(image, {
        x: (595.28 - size.width) / 2,
        y: 40 + (730 - size.height) / 2,
        width: size.width,
        height: size.height,
      });
    }
  }
  return doc.save();
}

/** Anexos autorizados para este PDF. Incorpora o conteúdo da página sem copiar
 * formulários, links, scripts ou metadados de navegação para o relatório. */
export async function appendExpenseReceipts(
  report: Uint8Array,
  receipts: { mime: string; url: string }[],
  ink: [number, number, number],
) {
  if (!receipts.length) return report;
  const doc = await PDFDocument.load(report);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const [i, item] of receipts.entries()) {
    const res = await fetch(item.url, { cache: "no-store" });
    if (!res.ok) throw new Error("Recibo indisponível. Atualize as despesas e tente novamente.");
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!bytes.length || bytes.length > 10 * 1024 * 1024)
      throw new Error("Recibo de despesa inválido.");
    const add = (part: number, count: number) => {
      const page = doc.addPage([595.28, 841.89]);
      page.drawText(
        "ANEXO " +
          (i + 1) +
          "   /   Recibo de despesa" +
          (count > 1 ? "   /   " + part + " de " + count : ""),
        { font, color: rgb(...ink), size: 11, x: 27, y: 802 },
      );
      return page;
    };
    if (item.mime === "application/pdf") {
      const source = await PDFDocument.load(bytes);
      if (!source.getPageCount()) throw new Error("Recibo sem páginas.");
      for (const [index, original] of source.getPages().entries()) {
        const embed = await doc.embedPage(original);
        const rotation = ((original.getRotation().angle % 360) + 360) % 360;
        const swap = rotation === 90 || rotation === 270;
        const scale = Math.min(
          541 / (swap ? embed.height : embed.width),
          742 / (swap ? embed.width : embed.height),
        );
        const w = embed.width * scale,
          h = embed.height * scale;
        add(index + 1, source.getPageCount()).drawPage(embed, {
          x: (595.28 - (swap ? h : w)) / 2 + (rotation === 180 ? w : rotation === 270 ? h : 0),
          y: (794 - (swap ? w : h)) / 2 + (rotation === 90 ? w : rotation === 180 ? h : 0),
          width: w,
          height: h,
          rotate: degrees(-rotation),
        });
      }
    } else {
      const image =
        item.mime === "image/png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
      const size = image.scaleToFit(541, 742);
      add(1, 1).drawImage(image, {
        x: (595.28 - size.width) / 2,
        y: (794 - size.height) / 2,
        ...size,
      });
    }
  }
  return doc.save();
}
