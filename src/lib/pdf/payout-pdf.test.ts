import { PDFDocument, PDFPage } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { computeStatement } from "../payout-statement";
import {
  payoutPdfCpf,
  payoutPdfAmount,
  payoutPdfReadiness,
  payoutPdfSplit,
  payoutPdfBalance,
  generatePayoutPdf,
  type PayoutPdfInput,
  type PayoutPdfReservation,
} from "./payout-pdf";
const reservation: PayoutPdfReservation = {
  payout_flow: "stayo",
  reservation_code: "RSV-00461",
  channel: "direta",
  guest_name: "Hóspede de teste",
  guest_cpf: "12345678909",
  checkin_date: "2026-10-30",
  checkout_date: "2026-11-02",
  gross_cents: 250000,
  cleaning_cents: 30000,
  platform_fee_cents: 0,
  owner_direct_cents: 0,
};
const input: PayoutPdfInput = {
  property: "Imóvel de teste",
  propertyCode: "TEST",
  competence: "2026-10",
  adminFeePercent: 20,
  reservations: [reservation],
  expenses: [],
  transfers: [],
  palette: {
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
  },
};
describe("PDF mensal de repasse", () => {
  it("gera o PDF parcial sem fontes incorporadas, inclusive as quatro deduções", async () => {
    const partial: PayoutPdfInput = {
      ...input,
      adminFeePercent: null,
      reservations: [
        {
          ...reservation,
          guest_cpf: null,
          channel: "booking",
          payout_flow: "platform_auto",
          owner_direct_cents: 25000,
        },
      ],
      transfers: [
        { competence: input.competence, amount_cents: 5000, paid_on: "2026-11-01", method: "pix" },
      ],
    };
    expect(payoutPdfReadiness(partial)).toBe(false);
    const { PDFDocument } = await import("pdf-lib");
    const document = await PDFDocument.load(await generatePayoutPdf(partial));
    expect(document.getPageCount()).toBeGreaterThan(0);
  });
  it("preserva o repasse de 1760 no balancete após pagamento e mantém saldo operacional zero", () => {
    const result = payoutPdfBalance({
      ...input,
      transfers: [
        { competence: "2026-10", amount_cents: 176000, paid_on: "2026-11-10", method: "pix" },
      ],
    });
    expect(result.closingAmount).toBe(176000);
    expect(result.statement.transferred).toBe(176000);
    expect(result.statement.balance).toBe(0);
  });
  it("pagamento parcial não reduz o valor apurado do balancete", () => {
    const result = payoutPdfBalance({
      ...input,
      transfers: [
        { competence: "2026-10", amount_cents: 50000, paid_on: "2026-11-10", method: "pix" },
      ],
    });
    expect(result.closingAmount).toBe(176000);
    expect(result.statement.balance).toBe(126000);
  });
  it("preserva os 11 dígitos do CPF, sem máscara", () => {
    expect(payoutPdfCpf("12345678909")).toBe("123.456.789-09");
  });
  it("ausência de CPF não inventa um documento", () => {
    expect(payoutPdfCpf(null)).toBe("Não informado");
  });
  it("valor ausente não é zero e bloqueia fechamento", async () => {
    const r = { ...reservation, gross_cents: 0, missing_amounts: ["gross"] };
    expect(payoutPdfAmount(r, "gross", 0)).toBe("Não informado");
    expect(payoutPdfReadiness({ ...input, reservations: [r] })).toBe(false);
    expect(payoutPdfBalance({ ...input, reservations: [r] }).statement.isFinalBalance).toBe(false);
  });
  it("cortesia de valor zero permite documento", () => {
    expect(
      payoutPdfReadiness({
        ...input,
        reservations: [
          { ...reservation, reservation_code: "RSV-00201", gross_cents: 0, cleaning_cents: 0 },
        ],
      }),
    ).toBe(true);
  });
  it("integração anterior não vira PDF definitivo; leitura v1.2 identificada permite", () => {
    const legacy = {
      ...reservation,
      central_reservation_id: "33333333-3333-4333-8333-333333333333",
      notes: null,
    };
    expect(payoutPdfReadiness({ ...input, reservations: [legacy] })).toBe(false);
    expect(
      payoutPdfReadiness({
        ...input,
        reservations: [{ ...legacy, notes: "[finance-contract:finance-v1.2.0-2026-12-08]" }],
      }),
    ).toBe(true);
  });
  it("RSV-00461 mantém bruto 2500, limpeza 300 e saldo 1760", () => {
    expect(computeStatement(input.competence, 20, [reservation], [], []).balance).toBe(176000);
  });
  it("canal Airbnb no Ravena não torna o fluxo automático", () => {
    const airbnb: PayoutPdfReservation = { ...reservation, channel: "airbnb" };
    expect(computeStatement(input.competence, 20, [airbnb], [], []).balance).toBe(176000);
  });
  it("reservas automáticas têm saldo STAYO zero", () => {
    expect(
      computeStatement(
        input.competence,
        20,
        [{ ...reservation, payout_flow: "platform_auto", owner_direct_cents: 176000 }],
        [],
        [],
      ).balance,
    ).toBe(0);
  });
  it("divisão padrão 20/80 sobre as diárias líquidas", () => {
    expect(payoutPdfSplit(reservation, 20)).toMatchObject({
      base: 220000,
      stayo: 44000,
      owner: 176000,
    });
  });
  it("reserva direta RSV-00461 apresenta total 2200, STAYO 440 e proprietário 1760 sem alterar o saldo", () => {
    const split = payoutPdfSplit(reservation, 20);
    expect(split.base).toBe(220000);
    expect(split.stayo).toBe(44000);
    expect(split.owner).toBe(176000);
    expect(split.owner).toBe(
      computeStatement(input.competence, 20, [reservation], [], []).ownerShare,
    );
  });
  it("exceção contratual 15/85 (Delle Alpi 506B)", () => {
    expect(payoutPdfSplit(reservation, 15)).toMatchObject({
      base: 220000,
      stayo: 33000,
      owner: 187000,
    });
  });
  it("arredondamento da parte STAYO nunca reduz a do proprietário além do centavo", () => {
    const s = payoutPdfSplit({ ...reservation, gross_cents: 9999, cleaning_cents: 0 }, 20);
    expect(s.stayo).toBe(2000);
    expect(s.owner).toBe(7999);
  });
  it("balancete soma os totais das reservas e separa recebimento Airbnb do saldo STAYO", () => {
    const auto: PayoutPdfReservation = {
      ...reservation,
      payout_flow: "platform_auto",
      channel: "airbnb",
      gross_cents: 461526,
      owner_direct_cents: 281975,
    };
    const result = payoutPdfBalance({
      ...input,
      reservations: [reservation, auto],
      transfers: [
        { competence: "2026-10", amount_cents: 20000, paid_on: "2026-10-10", method: "pix" },
      ],
      expenses: [
        {
          occurred_on: "2026-10-10",
          amount_cents: 10000,
          charged_to_owner: true,
          description: "Manutenção",
          category: "manutencao",
        },
      ],
    });
    expect(result.reservationCount).toBe(2);
    expect(result.totalReservations).toBe(651526);
    expect(result.airbnbReceived).toBe(281975);
    expect(result.totalReceived).toBe(301975);
    expect(result.statement.transferred).toBe(20000);
    expect(result.statement.balance).toBe(146000);
  });
  it("Airbnb recebido pela STAYO não é pagamento direto ao proprietário", () => {
    const result = payoutPdfBalance({
      ...input,
      reservations: [{ ...reservation, channel: "airbnb", owner_direct_cents: 176000 }],
    });
    expect(result.airbnbReceived).toBe(0);
    expect(result.statement.balance).toBe(176000);
  });
  it("modalidade pendente não confirma zero no PDF nem altera obrigação operacional", () => {
    const result = payoutPdfBalance({
      ...input,
      reservations: [
        { ...reservation, channel: "airbnb", missing_amounts: ["payout_flow_pending"] },
      ],
    });
    expect(result.airbnbReceived).toBeNull();
    expect(result.totalReceived).toBeNull();
    expect(result.statement.balance).toBe(176000);
    expect(result.statement.isFinalBalance).toBe(false);
  });
  it("Airbnb usa a mesma divisão 20/80 e mantém o recebimento comprovado separado", () => {
    const auto: PayoutPdfReservation = {
      ...reservation,
      payout_flow: "platform_auto",
      channel: "airbnb",
      gross_cents: 461526,
      cleaning_cents: 30000,
      platform_fee_cents: 54000,
      owner_direct_cents: 281976,
    };
    expect(payoutPdfSplit(auto, 20)).toMatchObject({ base: 377526, stayo: 75505, owner: 302021 });
    const result = payoutPdfBalance({ ...input, reservations: [reservation, auto] });
    expect(result.totalReservations).toBe(597526);
    expect(result.airbnbReceived).toBe(281976);
    expect(result.totalReceived).toBe(281976);
    expect(result.statement.balance).toBe(176000);
  });
  it("recebimento direto ausente não vira zero nem divisão estimada", () => {
    const result = payoutPdfBalance({
      ...input,
      reservations: [
        {
          ...reservation,
          channel: "airbnb",
          payout_flow: "platform_auto",
          missing_amounts: ["owner_direct"],
        },
      ],
    });
    expect(result.airbnbReceived).toBeNull();
    expect(result.totalReceived).toBeNull();
    expect(result.totalOwner).toBeNull();
    expect(result.statement.balance).toBe(0);
  });
  it("total do proprietário menos Airbnb e despesas é o saldo a repassar", () => {
    const auto = {
      ...reservation,
      channel: "airbnb",
      payout_flow: "platform_auto" as const,
      owner_direct_cents: 281976,
    };
    const result = payoutPdfBalance({
      ...input,
      reservations: [reservation, auto],
      expenses: [
        {
          occurred_on: "2026-10-12",
          amount_cents: 10000,
          charged_to_owner: true,
          description: "Reparo",
          category: "manutencao",
        },
      ],
    });
    expect(result.totalOwner).toBe(457976);
    expect(result.airbnbReceived).toBe(281976);
    expect(result.statement.expenseTotal).toBe(10000);
    expect(result.statement.balance).toBe(166000);
    expect(
      (result.totalOwner ?? 0) - (result.airbnbReceived ?? 0) - result.statement.expenseTotal,
    ).toBe(166000);
  });
  it("desconta também repasses STAYO realizados sem cobrar duas vezes", () => {
    const result = payoutPdfBalance({
      ...input,
      transfers: [
        { competence: "2026-10", amount_cents: 20000, paid_on: "2026-10-12", method: "pix" },
      ],
    });
    expect(result.totalOwner).toBe(176000);
    expect(result.statement.balance).toBe(156000);
    expect(
      (result.totalOwner ?? 0) - (result.totalReceived ?? 0) - result.statement.expenseTotal,
    ).toBe(156000);
  });
  it("balancete ignora reservas e repasses de outra competência", () => {
    const result = payoutPdfBalance({
      ...input,
      reservations: [reservation, { ...reservation, checkin_date: "2026-11-01" }],
      transfers: [
        { competence: "2026-11", amount_cents: 176000, paid_on: "2026-11-10", method: "pix" },
      ],
    });
    expect(result.reservationCount).toBe(1);
    expect(result.totalReservations).toBe(220000);
    expect(result.statement.balance).toBe(176000);
  });
});

describe("parcela já recebida pelo proprietário", () => {
  const mixed = {
    ...reservation,
    channel: "airbnb",
    central_reservation_id: "11111111-1111-4111-8111-111111111111",
    notes: "[finance-contract:finance-v1.2.0-2026-12-08]",
    closing_received_cents: 65000,
  };
  it("mantém cota, recebimento automático, complemento e baixa sem duplicação", () => {
    const result = payoutPdfBalance({
      ...input,
      reservations: [
        mixed,
        {
          ...reservation,
          payout_flow: "platform_auto",
          channel: "booking",
          owner_direct_cents: 176000,
          checkin_date: "2026-10-02",
          checkout_date: "2026-10-04",
        },
      ],
      transfers: [
        { competence: "2026-10", amount_cents: 10000, paid_on: "2026-11-02", method: "pix" },
      ],
    });
    expect(result).toMatchObject({
      totalOwner: 352000,
      autoConfirmed: 176000,
      airbnbReceived: 65000,
      otherDirectReceived: 176000,
      totalReceived: 251000,
      closingAmount: 111000,
      statement: { balance: 101000 },
    });
    const stale = { ...input, reservations: [{ ...mixed, closing_receipt_stale: true }] };
    expect(payoutPdfReadiness(stale)).toBe(false);
    expect(payoutPdfBalance(stale).totalReceived).toBeNull();
  });
  it("gera os três PDFs com a mesma dedução e legenda de saldo", async () => {
    const { payoutReceiptLabel } = await import("./payout-pdf");
    const { generateAnnualPayoutPdf } = await import("./payout-annual-pdf");
    const { generateConsolidatedPayoutPdf } = await import("./payout-consolidated-pdf");
    const x = { ...input, reservations: [mixed] };
    expect(payoutReceiptLabel(mixed, 20)).toMatch(/650,00.*1\.110,00/);
    const pdfs = await Promise.all([
      generatePayoutPdf(x),
      generateAnnualPayoutPdf({ ...x, year: 2026, includeFuture: false, lastClosed: "2026-12" }),
      generateConsolidatedPayoutPdf({
        competence: input.competence,
        palette: input.palette,
        edits: {},
        properties: [
          {
            id: "p",
            name: "Teste",
            code: "P",
            adminFeePercent: 20,
            reservations: [{ ...mixed, id: "r" }],
            expenses: [],
            transfers: [],
          },
        ],
      }),
    ]);
    for (const pdf of pdfs) expect(pdf.byteLength).toBeGreaterThan(1000);
  });
});

describe("PDF mensal com detalhamento", () => {
  it.each([0, 50000, 166000])(
    "exibe sempre o valor do mês, com baixa de %i centavos",
    async (paid) => {
      const spy = vi.spyOn(PDFPage.prototype, "drawText");
      const draw = vi.spyOn(PDFPage.prototype, "drawSvgPath");
      try {
        const bytes = await generatePayoutPdf({
          ...input,
          reservations: [{ ...reservation, channel: "airbnb" }],
          transfers: paid
            ? [
                {
                  competence: input.competence,
                  amount_cents: paid,
                  paid_on: "2026-11-02",
                  method: "pix",
                },
              ]
            : [],
          expenses: [
            {
              id: "e",
              category: "manutencao",
              description: "Observação interna",
              amount_cents: 10000,
              charged_to_owner: true,
              occurred_on: "2026-10-03",
            },
            {
              category: "limpeza",
              description: "Somente Stayo",
              amount_cents: 1200,
              charged_to_owner: false,
              occurred_on: "2026-10-04",
            },
            {
              category: "taxas",
              description: "Outro mês",
              amount_cents: 2300,
              charged_to_owner: true,
              occurred_on: "2026-11-04",
            },
          ],
          expenseReceiptIds: ["e"],
        });
        expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
        const labels = spy.mock.calls.map(([t]) => t).join(" ");
        expect(labels).toContain(
          "Total das hospedagens R$ 2.200,00 Stayo · 20% – R$ 440,00 Despesas – R$ 100,00 Saldo a repassar R$ 1.660,00",
        );
        expect(labels).toContain(
          "Em aberto R$ " + (paid === 0 ? "1.660,00" : paid === 50000 ? "1.160,00" : "0,00"),
        );
        expect(labels).toContain("Manutenção · Anexo 1");
        expect(labels).not.toMatch(
          /Observação interna|Outro mês|Somente Stayo|12345678909|Hóspede de teste|competência pela|Registros pendentes|Recibo de repasse/i,
        );
        expect(draw).toHaveBeenCalled();
      } finally {
        spy.mockRestore();
        draw.mockRestore();
      }
    },
  );
  it("rejeita referências a recibos de outra despesa", async () => {
    await expect(generatePayoutPdf({ ...input, expenseReceiptIds: ["outra"] })).rejects.toThrow(
      /vínculo/,
    );
  });
  it("mantém as reservas compactas e o detalhamento na segunda página de um mês longo", async () => {
    const draw = vi.spyOn(PDFPage.prototype, "drawText");
    try {
      const pdf = await generatePayoutPdf({
        ...input,
        reservations: Array.from({ length: 30 }, (_, i) => ({
          ...reservation,
          reservation_code: "TEST-" + i,
        })),
      });
      const pages = await PDFDocument.load(pdf);
      expect(pages.getPageCount()).toBeGreaterThan(3);
      const rows = draw.mock.calls.filter(([s]) => s.startsWith("TEST-"));
      expect(rows).toHaveLength(30);
      expect(rows[0]![1]!.y! - rows[1]![1]!.y!).toBeCloseTo(44);
      const index = draw.mock.calls.findIndex(([s]) => s === "Detalhamento do repasse");
      expect((draw.mock.contexts[index] as PDFPage).doc.getPages()[1]).toBe(
        draw.mock.contexts[index],
      );
    } finally {
      draw.mockRestore();
    }
  });
});
