import { afterEach, describe, expect, it, vi } from "vitest";
import { PDFDocument, PDFPage } from "pdf-lib";
import { generatePayoutPdf, type PayoutPdfInput, type PayoutPdfReservation } from "./payout-pdf";
import { generateAnnualPayoutPdf } from "./payout-annual-pdf";
import { generateConsolidatedPayoutPdf } from "./payout-consolidated-pdf";
import { ownerSection } from "./payout-owner-lines";
import { writeFinanceContractMarker } from "../finance-contract-version";

const stay: PayoutPdfReservation = {
  id: "r1",
  guest_name: "Nome reservado",
  guest_cpf: "00000000000",
  guest_document: "Documento privado",
  central_reservation_id: "central-1",
  channel: "airbnb",
  reservation_code: "EX-01",
  checkin_date: "2026-12-04",
  checkout_date: "2026-12-08",
  gross_cents: 283456,
  cleaning_cents: 33456,
  platform_fee_cents: 50000,
  owner_direct_cents: 0,
  notes: writeFinanceContractMarker("observação interna", true),
  closing_received_cents: 160000,
  payout_flow: "stayo",
};
const extra: PayoutPdfReservation = {
  ...stay,
  id: "e1",
  closing_source: stay.id!,
  central_reservation_id: null,
  channel: "outro",
  reservation_code: null,
  closing_kind: "extension",
  closing_nights: 1,
  closing_received_cents: null,
  gross_cents: 60000,
  cleaning_cents: 0,
  platform_fee_cents: 0,
  closing_note: "Saída prorrogada",
};
const base: PayoutPdfInput = {
  property: "Imóvel de teste",
  propertyCode: "simulado",
  competence: "2026-12",
  adminFeePercent: 20,
  reservations: [stay, extra],
  expenses: [],
  transfers: [{ competence: "2026-12", paid_on: "2026-12-20", amount_cents: 30000, method: "pix" }],
  palette: {
    navy: [0, 0, 0.2],
    ink: [0, 0, 0],
    soft: [0.9, 0.9, 0.9],
    muted: [0.2, 0.2, 0.2],
    paper: [1, 1, 1],
    onSolid: [1, 1, 1],
    cobalt: [0, 0, 0.5],
    border: [0.5, 0.5, 0.5],
    coral: [0.8, 0.1, 0.1],
    gold: [0.6, 0.4, 0.1],
  },
};
const property = (input: PayoutPdfInput) => ({
  ...input,
  id: "p",
  name: input.property,
  code: input.propertyCode,
  ownerId: "a",
  reservations: input.reservations.map((r, i) => ({ ...r, id: String(r.id ?? i) })),
});
const renderers = {
  mensal: generatePayoutPdf,
  anual: (data: PayoutPdfInput) =>
    generateAnnualPayoutPdf({ ...data, year: 2026, includeFuture: false, lastClosed: "2026-12" }),
  consolidado: (data: PayoutPdfInput) =>
    generateConsolidatedPayoutPdf({
      ...data,
      properties: [property(data)],
      edits: { notes: "Faxina R$ 334,56", title: "LIMPEZA", declarations: "Enxoval" },
    }),
};
function capture() {
  const draw = vi.spyOn(PDFPage.prototype, "drawText");
  return () =>
    draw.mock.calls
      .map(([s]) => s)
      .join(" ")
      .replace(/\s+/g, " ");
}
afterEach(() => vi.restoreAllMocks());
describe.each(Object.entries(renderers))("demonstrativo %s", (period, render) => {
  it("exibe duas parcelas, extra e saldo do mês sem bruto, documentos, custo interno ou anexo", async () => {
    const text = capture();
    const bytes = await render(base);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    expect(text()).toContain("Stayo 20%");
    expect(text()).toContain("Proprietário 80%");
    expect(text()).toContain("Airbnb");
    expect(text()).toContain("Prorrogação");
    expect(text()).toContain("1 diária extra");
    expect(text()).toContain("Saída prorrogada");
    expect(text()).toContain(
      period === "mensal"
        ? "R$ 1.600,00 já recebidos diretamente"
        : "R$ 1.600,00 já recebidos via Airbnb",
    );
    expect(text()).toContain("Já recebido pelo proprietário R$ 1.900,00");
    expect(text()).toContain(
      period === "mensal" ? "Saldo a repassar R$ 180,00" : "Falta repassar R$ 180,00",
    );
    expect(text()).not.toMatch(
      /334,56|2\.834,56|500,00|limpeza|enxoval|faxina|observação interna|Nome reservado|Documento privado|00000000000/i,
    );
  });
  it("não deixa custos entrarem por texto livre, categoria, alertas ou motivo de revisão", async () => {
    const text = capture();
    await render({
      ...base,
      reservations: [
        {
          ...stay,
          closing_note: "Límpeza R$ 334,56",
          missing_amounts: ["cleaning"],
          closing_received_cents: null,
        },
      ],
      expenses: [
        {
          category: "limpeza",
          description: "Diária extra de faxina",
          amount_cents: 33456,
          charged_to_owner: false,
          occurred_on: "2026-12-19",
        },
      ],
    });
    expect(text()).toContain("PARCIAL");
    expect(text()).toContain("VALOR EM APURAÇÃO");
    expect(text()).not.toMatch(/limpez|faxin|334,56|cleaning/i);
  });
  it("impede que uma cobrança separada exponha a despesa interna ou suma do saldo", async () => {
    await expect(
      render({
        ...base,
        expenses: [
          {
            category: "limpeza",
            description: "Serviço",
            amount_cents: 33456,
            charged_to_owner: true,
            occurred_on: "2026-12-14",
          },
        ],
      }),
    ).rejects.toThrow("despesa");
  });
});
it("recusa a junção de titulares distintos", async () => {
  await expect(
    generateConsolidatedPayoutPdf({
      ...base,
      properties: [property(base), { ...property(base), ownerId: "b" }],
      edits: {},
    }),
  ).rejects.toThrow("proprietário");
});
it("preserva a taxa por reserva, a multa e o canal sem somar o repasse automático novamente", async () => {
  const booking: PayoutPdfReservation = {
    ...stay,
    channel: "booking",
    payout_flow: "platform_auto",
    owner_direct_cents: 160000,
    closing_received_cents: null,
  };
  const fee: PayoutPdfReservation = {
    ...extra,
    channel: "direta",
    closing_source: null,
    closing_kind: "no_show",
    notes: "[admin-pct:15]",
  };
  const section = ownerSection({ ...base, reservations: [booking, fee] }, "");
  expect(section).toMatchObject({
    rate: null,
    balance: 21000,
    owner: 211000,
    platform: 160000,
    paid: 30000,
  });
  expect(section.rows[0]?.label).toBe("Booking");
  expect(section.rows[1]).toMatchObject({ label: "Não comparecimento", stayo: 9000, owner: 51000 });
});
it("não chama a diferença do automático de dívida e suspende saldo sem evidência de recebimento", () => {
  const auto: PayoutPdfReservation = {
    ...stay,
    payout_flow: "platform_auto",
    owner_direct_cents: 145000,
    closing_received_cents: null,
  };
  const input = { ...base, reservations: [auto], transfers: [] };
  const section = ownerSection(input, "");
  expect(section.rows[0]?.differs).toBe(true);
  expect(section.balance).toBe(0);
  expect(
    ownerSection({ ...input, reservations: [{ ...auto, owner_direct_cents: 0 }] }, "").balance,
  ).toBeNull();
  expect(
    ownerSection({ ...base, reservations: [{ ...stay, closing_receipt_stale: true }] }, "").balance,
  ).toBeNull();
});
it("repete cabeçalho e mantém cada lançamento na página, sem atingir o rodapé", async () => {
  const draw = vi.spyOn(PDFPage.prototype, "drawText");
  const reservations = Array.from({ length: 36 }, (_, i) => ({
    ...extra,
    reservation_code: "EXTRA-" + i,
    closing_source: null,
    closing_note: "Descrição extensa ".repeat(12),
  }));
  const pdf = await PDFDocument.load(await generatePayoutPdf({ ...base, reservations }));
  expect(pdf.getPageCount()).toBeGreaterThan(2);
  expect(draw.mock.calls.filter(([s]) => s === "Canal ou extra").length).toBeGreaterThan(1);
  const codes = draw.mock.calls.filter(([s]) => s.startsWith("EXTRA-"));
  expect(codes).toHaveLength(36);
  for (const [, pos] of codes) expect(pos?.y).toBeGreaterThan(50);
});

describe("Relatório mensal compacto", () => {
  const withoutReceipt = { ...stay, closing_received_cents: null };
  const monthly = { ...base, transfers: [], reservations: [withoutReceipt] };

  it("substitui dados ausentes por travessão sem inventar um canal, documento ou data", async () => {
    const text = capture();
    await generatePayoutPdf({
      ...monthly,
      property: monthly.propertyCode,
      reservations: [
        {
          ...withoutReceipt,
          guest_document: null,
          guest_cpf: null,
          channel: "",
          checkout_date: "",
        },
      ],
    });
    expect(text()).toContain("EX-01 — — — —");
    expect(text()).not.toMatch(/simulado|Outro|Não informado|04\/12 a|Invalid Date/);
  });

  it("remove dados pessoais copiados para observações, inclusive na prorrogação", async () => {
    const text = capture();
    await generatePayoutPdf({
      ...monthly,
      reservations: [
        { ...stay, closing_note: "CPF 000.000.000-00", missing_amounts: ["identity_pending"] },
        { ...extra, guest_name: "", closing_note: "A pedido de Nome reservado" },
        { ...extra, closing_note: "Contato teste@example.org" },
        { ...extra, closing_note: "Telefone (00) 90000-0000" },
      ],
    });
    expect(text()).toContain("Prorrogação");
    expect(text()).not.toMatch(/000\.000|Nome reservado|example\.org|90000-0000/);
  });

  it("mantém duas reservas com a mesma altura, logomarca e saldo logo acima", async () => {
    const draw = vi.spyOn(PDFPage.prototype, "drawText");
    const vector = vi.spyOn(PDFPage.prototype, "drawSvgPath");
    const pdf = await PDFDocument.load(
      await generatePayoutPdf({
        ...monthly,
        ownerName: "Titular do imóvel",
        reservations: [
          {
            ...withoutReceipt,
            reservation_code: "EX-02",
            guest_cpf: null,
            checkin_date: "2026-12-30",
            checkout_date: "2027-01-02",
            channel: "direta",
          },
          withoutReceipt,
        ],
      }),
    );
    expect(pdf.getPageCount()).toBe(1);
    const text = draw.mock.calls
      .map(([s]) => s)
      .join(" ")
      .replace(/\s+/g, " ");
    expect(text).toContain("2 reservas / 7 noites");
    expect(text).toContain("Saldo a repassar R$ 3.200,00");
    expect(text).toContain("EX-01 CPF ••••••");
    expect(text).toContain("EX-02 Ext. ••••••");
    expect(text).not.toMatch(
      /00000000000|Documento privado|Nome reservado|simulado|competência pela data|registros pendentes/i,
    );
    expect(text.indexOf("Balancete do mês")).toBeLessThan(text.indexOf("EX-01"));
    const pos = (s: string) => draw.mock.calls.find(([v]) => v === s)?.[1];
    expect(pos("EX-01")!.y! - pos("EX-02")!.y!).toBeCloseTo(44);
    expect(
      vector.mock.calls.some(
        ([, opts]) =>
          opts?.x !== undefined &&
          opts.y !== undefined &&
          opts.x < pos("Airbnb")!.x! &&
          Math.abs(opts.y - pos("Airbnb")!.y!) < 14,
      ),
    ).toBe(true);
  });

  it.each([
    [null, "A repassar", "1.600,00"],
    [50000, "Parcial", "1.100,00"],
    [160000, "Pago", "0,00"],
  ] as const)(
    "indica recebimento de %s centavos na reserva, uma só vez",
    async (amount, label, residual) => {
      const text = capture();
      await generatePayoutPdf({
        ...monthly,
        reservations: [{ ...stay, closing_received_cents: amount }],
      });
      const row = text().split("EX-01")[1]!.split("Total")[0]!;
      expect(row).toContain(label);
      if (amount === null) expect(row).not.toContain("Pago");
      expect(text()).toContain("Saldo a repassar R$ " + residual);
    },
  );

  it("não rateia a transferência mensal nem confunde o canal com quitação", async () => {
    const text = capture();
    await generatePayoutPdf({ ...monthly, transfers: base.transfers });
    expect(text()).toContain("Repasse mensal");
    expect(text()).toContain("Já recebido pelo proprietário R$ 300,00");
    expect(text()).toContain("Saldo a repassar R$ 1.300,00");
    expect(text().split("EX-01")[1]!.split("Total")[0]).not.toMatch(/Pago|A repassar/);
  });

  it("mantém o automático divergente fora da dívida e apresenta saldo a compensar", async () => {
    const text = capture();
    await generatePayoutPdf({
      ...base,
      reservations: [
        { ...withoutReceipt, payout_flow: "platform_auto", owner_direct_cents: 135000 },
      ],
    });
    expect(text()).toContain("confirmados R$ 1.350,00");
    expect(text()).toContain("Já recebido pelo proprietário R$ 1.650,00");
    expect(text()).toContain("Saldo a compensar R$ 300,00");
    expect(text()).toContain("Via plataforma");
    expect(text()).toContain("R$ 1.350,00 já recebidos via Airbnb");
    expect(text()).toContain("diferença não altera o saldo");
  });

  it("mantém a apuração em aberto sem expor a reserva indisponível nem indicar um mês vazio", async () => {
    const text = capture();
    await generatePayoutPdf({
      ...monthly,
      reservations: [{ ...withoutReceipt, missing_amounts: ["receivable_unavailable"] }],
    });
    expect(text()).toContain("PARCIAL");
    expect(text()).toContain("VALOR EM APURAÇÃO");
    expect(text()).not.toMatch(/Sem reservas|EX-01|Registros pendentes/);
  });

  it("não repete códigos ou cabeçalhos sem linhas quando a observação ocupa outra página", async () => {
    const draw = vi.spyOn(PDFPage.prototype, "drawText");
    const pdf = await PDFDocument.load(
      await generatePayoutPdf({
        ...monthly,
        reservations: [
          { ...withoutReceipt, closing_note: "Comentário sobre a estadia. ".repeat(104) },
        ],
      }),
    );
    expect(pdf.getPageCount()).toBe(2);
    expect(draw.mock.calls.filter(([v]) => v === "Reserva / Doc.")).toHaveLength(1);
    expect(draw.mock.calls.filter(([v]) => v === "EX-01")).toHaveLength(1);
  });
});
