import { afterEach, describe, expect, it, vi } from "vitest";
import { PDFDocument, PDFPage } from "pdf-lib";
import type { ClosedReport } from "../payout-month-document";
import { generateClosedReportPdf } from "./payout-closed";
import type { PayoutPdfPalette } from "./payout-pdf";

const palette: PayoutPdfPalette = {
  navy: [0, 0, 0.2],
  cobalt: [0, 0, 0.6],
  coral: [0.7, 0, 0],
  gold: [0.5, 0.4, 0],
  paper: [1, 1, 1],
  ink: [0, 0, 0],
  muted: [0.4, 0.4, 0.4],
  border: [0.8, 0.8, 0.8],
  soft: [0.95, 0.95, 0.95],
  onSolid: [1, 1, 1],
};
// One synthetic pixel in place of all proprietary images.
const pixel = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
  ),
  (c) => c.charCodeAt(0),
);
const assets = { logo: pixel, signature: { mime: "image/png", bytes: pixel } } as const;
const row = {
  code: "RSV-99001",
  channel: "airbnb",
  arrival: "2026-12-29",
  departure: "2027-01-03",
  pct: 20,
  net: 100000,
  fee: 20000,
  share: 80000,
  received: 30000,
};
const report: ClosedReport = {
  month: "2026-12",
  version: 2,
  lines: [row],
  property: "Apartamento de teste",
  closedAt: "2027-01-01T01:00:00.000Z",
  expenses: 10000,
  transfers: 5000,
  balance: 35000,
};
const render = (input: ClosedReport) => generateClosedReportPdf(input, palette, assets);

afterEach(() => {
  vi.restoreAllMocks();
});
describe("Demonstrativo do fechamento", () => {
  it("mantém a versão, data local, cota, crédito direto, despesas e baixa, sem texto privado", async () => {
    const spy = vi.spyOn(PDFPage.prototype, "drawText");
    const line = {
      ...row,
      code: "SEGREDO",
      channel: "SEGREDO",
      notes: "SEGREDO",
      guest_name: "SEGREDO",
    };
    const pdf = await PDFDocument.load(await render({ ...report, lines: [line] }));
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getTitle()).toContain("Versão 2");
    const labels = spy.mock.calls.map(([text]) => text);
    expect(labels).toEqual(
      expect.arrayContaining([
        "Fechamento em 31/12/2026",
        "29/12/2026 a 03/01/2027",
        "R$ 800,00",
        "R$ -300,00",
        "R$ -100,00",
        "R$ -50,00",
        "R$ 350,00",
        "Parcial",
      ]),
    );
    expect(labels.join(" ")).not.toMatch(/SEGREDO|CPF|limpeza|bruto|tarifa/i);
  });
  it("repete o cabeçalho sem duplicar totais ou perder linhas", async () => {
    const spy = vi.spyOn(PDFPage.prototype, "drawText");
    const pdf = await PDFDocument.load(
      await render({ ...report, lines: Array(70).fill(row), balance: 3485000 }),
    );
    expect(pdf.getPageCount()).toBeGreaterThan(3);
    const labels = spy.mock.calls.map(([text]) => text);
    expect(labels.filter((t) => t === "RSV-99001")).toHaveLength(70);
    expect(labels.filter((t) => t === "Origem e período")).toHaveLength(pdf.getPageCount());
    expect(labels.filter((t) => t === "Resumo do mês")).toHaveLength(1);
  });
  it("distingue saldo a compensar, zerado e prévia", async () => {
    const spy = vi.spyOn(PDFPage.prototype, "drawText");
    await render({ ...report, expenses: 46000, balance: -1000 });
    expect(spy.mock.calls.some(([t]) => t === "A compensar")).toBe(true);
    spy.mockClear();
    await render({ ...report, expenses: 45000, balance: 0 });
    expect(spy.mock.calls.some(([t]) => t === "Sem saldo")).toBe(true);
    spy.mockClear();
    await render({ ...report, version: 0, preliminary: true });
    expect(spy.mock.calls.some(([t]) => t === "Prévia parcial")).toBe(true);
    expect(spy.mock.calls.some(([t]) => t === "R$ 350,00")).toBe(false);
  });
  it("recusa saldo ou parcelas inconsistentes e assinatura inválida", async () => {
    await expect(render({ ...report, balance: 35001 })).rejects.toThrow(/versão salva/);
    await expect(render({ ...report, lines: [{ ...row, net: 100001 }] })).rejects.toThrow(
      /versão salva/,
    );
    await expect(
      generateClosedReportPdf(report, palette, {
        ...assets,
        signature: { mime: "image/png", bytes: new Uint8Array(0) },
      }),
    ).rejects.toThrow();
  });
});
