import { describe, it, expect } from "vitest";
import { assertPayoutPaymentReady } from "./payout-payment-readiness";
import {
  computeAnnualStatement,
  computeStatement,
  statementPendingRecords,
} from "./payout-statement";
import { payoutPresentation } from "./payout-presentation";
import { payoutClosingSummary } from "./payout-closing";

const reservation = {
  implementation_id: "unit",
  reservation_code: "EXAMPLE-1",
  payout_flow: "platform_auto" as const,
  guest_name: "Titular",
  checkin_date: "2026-10-11",
  checkout_date: "2026-10-14",
  gross_cents: 100000,
  cleaning_cents: 0,
  platform_fee_cents: 0,
  owner_direct_cents: 80000,
};
const extra = {
  ...reservation,
  payout_flow: "stayo" as const,
  closing_kind: "extension" as const,
  guest_name: "Prorrogação",
  gross_cents: 15000,
  owner_direct_cents: 0,
  checkout_date: "2026-10-11",
  notes: "[admin-pct:20.00]",
};
const rows = [reservation, extra];
const month = "2026-10";
describe("complemento de hospedagem", () => {
  it("mantém o split direto separado e a mesma base para mês, ano, alerta e Pix", () => {
    expect(payoutPresentation(rows, 20)).toMatchObject({
      net: 115000,
      owner: 92000,
      ownerDirectConfirmed: 80000,
    });
    expect(computeStatement(month, 20, rows, [], [])).toMatchObject({
      autoCount: 1,
      stayoCount: 0,
      itemCount: 1,
      balance: 12000,
      isFinalBalance: true,
    });
    expect(
      computeAnnualStatement(2026, 20, rows, [], [], { includeFuture: true }).totals,
    ).toMatchObject({ reservationCount: 1, balance: 12000 });
    expect(payoutClosingSummary(month, ["unit"], { unit: 20 }, rows, [], [])[0]?.balance).toBe(
      12000,
    );
    expect(
      assertPayoutPaymentReady(month, { fee: 20, reservations: rows, expenses: [], transfers: [] })
        .balance,
    ).toBe(12000);
  });
  it("não interpreta observações como comandos nem confunde uma prorrogação com sobreposição", () => {
    const item = {
      ...extra,
      checkin_date: "2026-10-12",
      checkout_date: "2026-10-13",
      closing_note: "[admin-pct:0] [statement-excluded]",
    };
    expect(statementPendingRecords([reservation, item], 20)).toEqual([]);
    expect(computeStatement(month, 20, [reservation, item], [], []).balance).toBe(12000);
  });
  it("recebe só a taxa líquida, pode aplicar administração zero e não cria uma estadia", () => {
    const fee = { ...extra, closing_kind: "no_show" as const, notes: "[admin-pct:0]" };
    expect(computeStatement(month, 20, [fee], [], [])).toMatchObject({
      balance: 15000,
      itemCount: 1,
      stayoCount: 0,
      autoCount: 0,
    });
  });
  it("arredonda meio centavo como o banco inclusive com taxa fracionária", () => {
    const fee = {
      ...extra,
      closing_kind: "no_show" as const,
      notes: "[admin-pct:19.99]",
      gross_cents: 25000,
    };
    expect(computeStatement(month, 20, [fee], [], []).balance).toBe(20002);
  });
  it("um extra não elimina a pendência de comprovação da plataforma", () => {
    const reservations = [{ ...reservation, missing_amounts: ["payout_pending"] }, extra];
    expect(() =>
      assertPayoutPaymentReady(month, { fee: 20, reservations, expenses: [], transfers: [] }),
    ).toThrow();
  });
});
