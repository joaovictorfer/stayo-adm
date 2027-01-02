import { PDFDocument, PDFPage } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildIncident, type Incident } from "../payout-incidents";
import type { MonthSource } from "../payout-month-document";
import { generateIncidentReport } from "./payout-incidents";
import type { PayoutPdfPalette } from "./payout-pdf";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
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
// Pixel sintético no lugar da marca. Todos os dados abaixo são fictícios.
const logo = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
  ),
  (c) => c.charCodeAt(0),
);

const sample = buildIncident(
  {
    implementationId: id(1),
    code: "RSV-99999",
    arrival: "2026-12-29",
    departure: "2027-01-03",
    date: "2027-01-01",
    kind: "refund",
    cause: "storm",
    net: 100000,
    services: 10000,
    pct: 20,
    requested: 95000,
    posted: 20000,
    scheduled: 5000,
    batch: 72000,
    breakfasts: 2,
    lunches: 1,
    lights: 1,
    estimate: 15000,
    suspended: 5000,
    destinationId: null,
    movedOn: null,
  },
  id(10),
);
function source(items: Incident[] = [sample]): MonthSource {
  return {
    month: "2026-12",
    implementationId: id(1),
    property: "Vêneto X999",
    owner: id(2),
    core: id(3),
    mode: null,
    fee: 20,
    status: "ativo",
    pixOpen: false,
    expenses: [],
    transfers: [],
    rows: items.map((i) => ({
      id: i.rowId,
      code: i.code,
      arrival: i.arrival,
      departure: i.departure,
      parent: null,
      origin: id(50),
      item: false,
      revision: "PRIVADO",
      channel: "airbnb",
      pct: null,
      gross: i.net,
      cleaning: i.services,
      platform: 0,
      netted: false,
      direct: i.batch,
      fixed: false,
      excluded: false,
      issues: [],
      pendingIdentity: false,
      locked: false,
    })),
  };
}
const render = (items: Incident[], s = source()) =>
  generateIncidentReport(s, items, palette, { logo });
const capture = () => {
  const spy = vi.spyOn(PDFPage.prototype, "drawText");
  return () => spy.mock.calls.map(([label]) => label).join(" ");
};
afterEach(() => {
  vi.restoreAllMocks();
});

describe("Prévia de ocorrências do proprietário", () => {
  it("separa o ajuste do canal e sua simulação, sem divulgar lote, custo privado ou valor suspenso", async () => {
    const labels = capture();
    await render([sample]);
    expect(labels()).toContain("INFORME PRELIMINAR");
    expect(labels()).toContain("Temporal · Reembolso");
    expect(labels()).toContain("29/12/2026 a 03/01/2027");
    expect(labels()).toContain("Ajuste lançado pelo canal R$ 200,00");
    expect(labels()).toContain("Ajuste programado pelo canal R$ 50,00");
    expect(labels()).toContain("Redução simulada da sua parcela R$ 200,00");
    expect(labels()).toContain("referência em análise R$ 100,00");
    expect(labels()).not.toMatch(
      /00000000-|PRIVADO|CPF|limpeza|serviços|720,00|950,00|150,00|Saldo individual/i,
    );
  });
  it("separa o pedido da realocação e não exibe dados do destino", async () => {
    const labels = capture();
    const items: Incident[] = [
      { ...sample, kind: "request", posted: null, scheduled: null },
      {
        ...sample,
        kind: "move",
        rowId: id(11),
        code: "RSV-99998",
        movedOn: "2027-01-01",
        destinationId: id(32),
        destinationShare: 44100,
        destinationReceived: 40200,
      },
    ];
    await render(items, source(items));
    expect(labels()).toContain("Valor solicitado pelo hóspede R$ 950,00");
    expect(labels()).toContain("Data da mudança 01/01/2027");
    expect(labels()).not.toMatch(/00000000-|441,00|402,00|Redução simulada|Saldo individual/);
  });
  it("mostra o acerto apenas após conferência e conserva o sinal sem emitir cobrança", async () => {
    const labels = capture();
    const r = {
      ...sample,
      resolved: true,
      evidence: true,
      paid: 7500,
      recovered: 0,
      authorized: 5000,
      expenseId: id(5),
      received: 60000,
      entitlement: 56000,
      scheduled: null,
      suspended: 0,
    };
    const s = source();
    await render([r], s);
    expect(labels()).toContain("Em conferência");
    expect(labels()).not.toContain("Diferença a conferir");
    s.expenses.push({
      id: id(5),
      charged_to_owner: true,
      occurred_on: "2026-12-31",
      amount_cents: 5000,
    });
    await render([r], s);
    expect(labels()).toContain("Diferença a conferir R$ 90,00");
    await render([{ ...r, received: 30000 }], s);
    expect(labels()).toContain("Saldo individual a repassar R$ 210,00");
  });
  it("permite a prévia interna sem titular e omite até o acerto conferido", async () => {
    const labels = capture();
    await render(
      [
        {
          ...sample,
          resolved: true,
          evidence: true,
          paid: 0,
          recovered: 0,
          authorized: 0,
          received: 12000,
          entitlement: 56000,
          scheduled: null,
          suspended: 0,
        },
      ],
      { ...source(), owner: null },
    );
    expect(labels()).toContain("USO INTERNO");
    expect(labels()).toContain("Vínculo pendente");
    expect(labels()).not.toMatch(/120,00|560,00|440,00|Saldo individual|Redução simulada/);
  });
  it("recusa vazio, duplicidade, outro imóvel, período errado e reserva divergente", async () => {
    await expect(render([])).rejects.toThrow();
    await expect(render([sample, sample])).rejects.toThrow();
    await expect(render([sample], { ...source(), month: "2027-01" })).rejects.toThrow();
    for (const patch of [
      { implementationId: id(7) },
      { code: "RSV-77777" },
      { rowId: id(9) },
      { departure: "2027-01-05" },
    ]) {
      await expect(render([{ ...sample, ...patch }])).rejects.toThrow();
    }
    await expect(
      render([sample], { ...source(), property: "CPF 123.456.789-10" }),
    ).rejects.toThrow();
  });
  it("repete a identificação e mantém cada reserva inteira em uma página", async () => {
    const draw = vi.spyOn(PDFPage.prototype, "drawText");
    const items = Array.from({ length: 16 }, (_, n) => ({
      ...sample,
      rowId: id(100 + n),
      code: "RSV-" + (90000 + n),
    }));
    const pdf = await PDFDocument.load(await render(items, source(items)));
    expect(pdf.getPageCount()).toBeGreaterThan(1);
    expect(draw.mock.calls.filter(([t]) => t === "Vêneto X999")).toHaveLength(pdf.getPageCount());
    expect(draw.mock.calls.filter(([t]) => t.startsWith("RSV-"))).toHaveLength(items.length);
    const pages = (isLabel: (text: string) => boolean) =>
      draw.mock.calls.flatMap(([text], i) => (isLabel(text) ? [draw.mock.contexts[i]] : []));
    expect(pages((t) => t.startsWith("RSV-"))).toEqual(pages((t) => t === "Em conferência"));
  });
});
