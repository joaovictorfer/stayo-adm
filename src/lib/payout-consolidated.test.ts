import { describe, expect, it } from "vitest";
import {
  buildConsolidated,
  splitDeduction,
  type ConsolidatedProperty,
} from "./payout-consolidated";

const res = (id: string, gross: number) => ({
  id,
  payout_flow: "stayo" as const,
  reservation_code: id,
  channel: "direta",
  guest_name: "Hóspede",
  guest_cpf: "12345678909",
  checkin_date: "2026-11-10",
  checkout_date: "2026-11-12",
  gross_cents: gross,
  cleaning_cents: 0,
  platform_fee_cents: 0,
  owner_direct_cents: 0,
  missing_amounts: [],
});
const prop = (id: string, gross: number, expense = 0): ConsolidatedProperty => ({
  id,
  name: id,
  ownerId: "titular-comum",
  code: id,
  adminFeePercent: 20,
  reservations: [res(`${id}-r`, gross)],
  expenses: expense
    ? [
        {
          occurred_on: "2026-11-30",
          amount_cents: expense,
          charged_to_owner: true,
          description: "Taxa de implantação",
          category: "implantacao",
        },
      ]
    : [],
  transfers: [],
});

describe("relatório conjunto de repasse", () => {
  it("divide o abatimento em centavos sem perder valor", () => {
    expect(splitDeduction(150000, 3)).toEqual([50000, 50000, 50000]);
    expect(splitDeduction(100, 3)).toEqual([34, 33, 33]);
  });
  it("soma os saldos reais e desconta o abatimento registrado de cada imóvel", () => {
    const c = buildConsolidated("2026-11", [prop("A", 100000, 50000), prop("B", 100000, 50000)]);
    expect(c.totals.owner).toBe(160000);
    expect(c.totals.realBalance).toBe(60000);
  });
  it("ajustes do documento não mudam o saldo real", () => {
    const c = buildConsolidated("2026-11", [prop("A", 100000)], {
      hidden: [],
      overrides: { "A-r": { owner: 1 } },
      extras: [{ id: "x", label: "Crédito", cents: 1000 }],
    });
    expect(c.totals.owner).toBe(1);
    expect(c.totals.realBalance).toBe(80000);
    expect(c.totals.documentBalance).toBe(81000);
  });
  it("esconder reserva só tira a linha do documento", () => {
    const c = buildConsolidated("2026-11", [prop("A", 100000)], { hidden: ["A-r"] });
    expect(c.totals.reservations).toBe(0);
    expect(c.totals.realBalance).toBe(80000);
  });
});

describe("PDF conjunto", () => {
  it("gera o documento com vários imóveis e ajustes", async () => {
    const { generateConsolidatedPayoutPdf } = await import("./pdf/payout-consolidated-pdf");
    const palette = {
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
    } as never;
    const pdf = await generateConsolidatedPayoutPdf({
      competence: "2026-11",
      palette,
      properties: [prop("A", 100000, 50000), prop("B", 90000)],
      edits: { notes: "Teste", extras: [{ id: "1", label: "Crédito", cents: 500 }] },
    });
    expect(pdf.byteLength).toBeGreaterThan(1000);
  });
});

it("separa recebimentos externos do saldo consolidado e suspende o total com declaração vencida", () => {
  const a = prop("A", 100000);
  const b = prop("B", 100000, 10000);
  const mixed = {
    ...a.reservations[0]!,
    central_reservation_id: "11111111-1111-4111-8111-111111111111",
    notes: "[finance-contract:finance-v1.2.0-2026-12-08]",
    closing_received_cents: 55000,
  };
  const result = buildConsolidated("2026-11", [{ ...a, reservations: [mixed] }, b]);
  expect(result.totals).toMatchObject({
    owner: 160000,
    receivedOutside: 55000,
    realBalance: 95000,
    documentBalance: 95000,
  });
  expect(result.unresolved).toBe(false);
  expect(
    buildConsolidated("2026-11", [
      { ...a, reservations: [{ ...mixed, closing_receipt_stale: true }] },
      b,
    ]),
  ).toMatchObject({ unresolved: true, partial: true });
});
