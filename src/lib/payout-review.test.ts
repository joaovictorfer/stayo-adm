import { describe, expect, it } from "vitest";
import { reviewMonth, reviewSplit } from "./payout-review";
import { assertPayoutPaymentReady } from "./payout-payment-readiness";
import { payoutPdfReadiness, payoutPdfBalance, type PayoutPdfReservation } from "./pdf/payout-pdf";
import { writeFinanceContractMarker } from "./finance-contract-version";

const direct: PayoutPdfReservation = {
  reservation_code: "TEST-01",
  channel: "direta",
  checkin_date: "2026-12-01",
  checkout_date: "2026-12-04",
  gross_cents: 150000,
  cleaning_cents: 10000,
  platform_fee_cents: 0,
  owner_direct_cents: 0,
  guest_name: "Titular Simulado",
  guest_cpf: null,
  payout_flow: "stayo",
  missing_amounts: ["platform_fee", "identity_pending"],
  central_reservation_id: "11111111-1111-4111-8111-111111111111",
  notes: writeFinanceContractMarker(null, true),
};
const airbnb: PayoutPdfReservation = {
  ...direct,
  reservation_code: "TEST-02",
  channel: "airbnb",
  checkin_date: "2026-12-10",
  checkout_date: "2026-12-14",
  central_reservation_id: "22222222-2222-4222-8222-222222222222",
  gross_cents: 320000,
  cleaning_cents: 30000,
  platform_fee_cents: 40000,
  missing_amounts: [],
};
const input = {
  reservations: [direct, airbnb],
  competence: "2026-12",
  adminFeePercent: 20,
  fee: 20,
  expenses: [],
  transfers: [],
};
describe("Conferência do repasse", () => {
  it("a hipótese de taxa zero explica os centavos sem preencher o registro, assinar o extrato ou liberar Pix", () => {
    const original = structuredClone(input);
    const details = reviewSplit(direct, 20);
    expect(details).toMatchObject({ base: 140000, owner: 112000, stayo: 28000, scenario: true });
    expect(reviewSplit(airbnb, 20)).toMatchObject({
      base: 250000,
      owner: 200000,
      stayo: 50000,
      scenario: false,
    });
    const full = reviewMonth(input.reservations, 20);
    expect(full).toMatchObject({ scenario: true, owner: 312000, net: 390000, stayo: 78000 });
    expect(payoutPdfBalance(input).statement.balance).toBe(full.owner);
    expect(payoutPdfReadiness(input)).toBe(false);
    expect(() => assertPayoutPaymentReady(input.competence, input)).toThrow("incompleto");
    expect(input).toEqual(original);
  });
  it("zero registrado não é estimativa, mas a pendência cadastral ainda impede o Pix", () => {
    const rows = [{ ...direct, missing_amounts: ["identity_pending"] }, airbnb];
    expect(reviewMonth(rows, 20)).toMatchObject({ scenario: false, owner: 312000 });
    expect(() =>
      assertPayoutPaymentReady(input.competence, { ...input, reservations: rows }),
    ).toThrow("preliminar");
    const valid = [{ ...direct, missing_amounts: [] }, airbnb];
    expect(
      assertPayoutPaymentReady(input.competence, { ...input, reservations: valid }).balance,
    ).toBe(312000);
  });
  it.each([
    "gross",
    "cleaning",
    "inconsistent",
    "payout_flow_pending",
    "classify:platform_fee",
    "receivable_unavailable",
    "central_cancelled_or_blocked",
  ])("omite saldo sem fonte coerente para %s", (marker) => {
    const row = { ...direct, missing_amounts: [marker] };
    expect(reviewMonth([row, airbnb], 20)).toMatchObject({
      scenario: false,
      unavailable: true,
      owner: null,
    });
    expect(reviewSplit(row, 20).owner).toBeNull();
  });
  it("nunca presume taxa ausente de plataforma, valor anterior, taxa sem contrato ou versão antiga", () => {
    for (const row of [
      { ...direct, channel: "airbnb" },
      { ...direct, platform_fee_cents: 2500 },
      { ...direct, notes: null },
    ])
      expect(reviewSplit(row, 20)).toMatchObject({ scenario: false, owner: null });
    expect(reviewSplit(direct, null)).toMatchObject({ scenario: false, owner: null });
  });
  it("exclui reservas ocultas, usa a taxa da estadia e não desconta duas vezes", () => {
    const rows = [
      { ...direct, notes: "[statement-excluded]" },
      { ...airbnb, notes: writeFinanceContractMarker("[fee-netted] [admin-pct:25]", true) },
    ];
    expect(reviewMonth(rows, 20)).toMatchObject({
      owner: 217500,
      stayo: 72500,
      net: 290000,
      scenario: false,
    });
  });
  it("não apresenta pagamento direto retido como comprovado", () => {
    const row = {
      ...airbnb,
      payout_flow: "platform_auto" as const,
      owner_direct_cents: 50000,
      missing_amounts: ["payout_pending"],
    };
    expect(reviewSplit(row, 20).directConfirmed).toBe(false);
    expect(reviewMonth([row], 20).directPending).toBe(true);
    expect(payoutPdfBalance({ ...input, reservations: [row] }).statement.balance).toBe(0);
  });
});

it("não trata o valor calculado como pagamento pela plataforma quando o comprovante está ausente", () => {
  const auto = { ...airbnb, payout_flow: "platform_auto" as const, owner_direct_cents: 0 };
  const noEvidence = { ...input, reservations: [{ ...direct, missing_amounts: [] }, auto] };
  expect(payoutPdfBalance(noEvidence).statement.isFinalBalance).toBe(false);
  expect(() => assertPayoutPaymentReady(input.competence, noEvidence)).toThrow("preliminar");
});
