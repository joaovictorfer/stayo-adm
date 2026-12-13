import { describe, expect, it } from "vitest";
import { ownerMonthProjection } from "./owner-workspace";
import { payoutChannelGroups } from "./payout-channel-groups";
import { payoutClosingSummary } from "./payout-closing";
import { buildConsolidated } from "./payout-consolidated";
import { assertPayoutPaymentReady, payoutPaymentStatement } from "./payout-payment-readiness";
import { payoutDisplayRate, payoutPendingLabel, payoutPresentation } from "./payout-presentation";
import {
  CENTRAL_CANCELLED_OR_BLOCKED,
  computeAnnualStatement,
  computeStatement,
  isStatementExcluded,
  RECEIVABLE_UNAVAILABLE,
  reservationSplit,
} from "./payout-statement";
import { payoutPdfBalance, payoutPdfReadiness } from "./pdf/payout-pdf";

const month = "2026-10";
const row = {
  id: "test",
  implementation_id: "project",
  reservation_code: "TEST",
  guest_name: "Titular sintético",
  guest_cpf: null,
  channel: "direta",
  payout_flow: "stayo" as const,
  checkin_date: "2026-10-02",
  checkout_date: "2026-10-05",
  gross_cents: 100000,
  cleaning_cents: 0,
  platform_fee_cents: 0,
  owner_direct_cents: 0,
};
const operational = {
  ...row,
  id: "op",
  reservation_code: "OP",
  guest_name: "Apenas operacional",
  gross_cents: 300000,
  manual_amounts: ["gross"],
  missing_amounts: [RECEIVABLE_UNAVAILABLE],
};
const input = { reservations: [row, operational], expenses: [], transfers: [] };

it("isola o histórico cancelado nos relatórios e bloqueia Pix mesmo havendo saldo de outra reserva", () => {
  const cancelled = { ...operational, missing_amounts: [CENTRAL_CANCELLED_OR_BLOCKED] };
  const reservations = [row, cancelled];
  const ctx = { ...input, fee: 20, reservations };
  const s = payoutPaymentStatement(month, ctx);
  expect(s).toMatchObject({ balance: 80000, unavailableCount: 1, isFinalBalance: false });
  expect(s.pendingRecords).toEqual([
    { code: "OP", guest: "", reasons: [expect.stringMatching(/cancelada ou bloqueada/)] },
  ]);
  expect(() => assertPayoutPaymentReady(month, ctx)).toThrow(/canceladas/);
  expect(payoutPdfReadiness({ reservations, competence: month, adminFeePercent: 20 })).toBe(false);
  expect(payoutPresentation(reservations, 20).owner).toBe(80000);
  const owner = ownerMonthProjection(month, 20, reservations, [], []);
  expect(owner.reservations.map((r) => r.id)).toEqual([row.id]);
  expect(owner.balance).toBeNull();
});

describe("reserva operacional sem recebível", () => {
  it("preserva os valores manuais fora do cálculo e bloqueia a liquidação", () => {
    expect(isStatementExcluded(operational)).toBe(true);
    const ctx = { ...input, fee: 25 };
    const s = payoutPaymentStatement(month, ctx);
    expect(s).toMatchObject({
      balance: 75000,
      stayoCount: 1,
      isFinalBalance: false,
      unavailableCount: 1,
    });
    expect(s.pendingRecords.map((p) => p.code)).toEqual(["OP"]);
    expect(payoutPendingLabel(s.pendingRecords[0]!)).toContain("OP — recebível indisponível");
    expect(JSON.stringify(s.pendingRecords)).not.toContain(operational.guest_name);
    expect(() => assertPayoutPaymentReady(month, ctx)).toThrow("recebíveis");
    expect(operational.gross_cents).toBe(300000);
    const restored = { ...operational, missing_amounts: [], notes: "[statement-excluded]" };
    expect(computeStatement(month, 25, [row, restored], [], [])).toMatchObject({
      isFinalBalance: true,
      balance: 75000,
    });
  });

  it("não inclui a estadia nos detalhamentos e mantém a pendência só na competência afetada", () => {
    const pdf = { ...input, competence: month, adminFeePercent: 25 };
    expect(payoutPdfReadiness(pdf)).toBe(false);
    expect(payoutPdfBalance(pdf)).toMatchObject({
      reservationCount: 1,
      totalReservations: 100000,
      statement: { isFinalBalance: false },
    });
    expect(payoutPresentation(input.reservations, 25).owner).toBe(75000);
    expect(payoutChannelGroups(input.reservations, 25)[0]?.reservations).toEqual([row]);
    const owner = ownerMonthProjection(month, 25, input.reservations, [], []);
    expect(owner.reservations.map((r) => r.id)).toEqual([row.id]);
    expect(owner.balance).toBeNull();
    const annual = computeAnnualStatement(2026, 25, input.reservations, [], [], {
      includeFuture: false,
      lastClosed: "2026-12",
    });
    expect(annual.preliminaryMonths).toEqual([month]);
    expect(annual.totals.balance).toBe(75000);
    const group = buildConsolidated(month, [{ ...pdf, name: "Teste", id: "p", code: "p" }]);
    expect(group.partial).toBe(true);
    expect(group.sections[0]?.rows.map((r) => r.id)).toEqual([row.id]);
  });

  it("não cria cobrança nem recebimento direto sem confirmação", () => {
    const auto = {
      ...operational,
      payout_flow: "platform_auto" as const,
      owner_direct_cents: 50000,
    };
    expect(computeStatement(month, 25, [auto], [], [])).toMatchObject({
      autoCount: 0,
      autoOwnerDirect: 0,
      isFinalBalance: false,
    });
    expect(payoutClosingSummary(month, ["project"], {}, [operational], [], [])[0]).toMatchObject({
      state: "preliminar",
      dueDay10: false,
      balance: 0,
    });
  });
});

describe("taxa de administração", () => {
  it.each([null, "", "  ", -1, "101", "x", Number.NaN])(
    "mantém a taxa %s pendente sem gerar saldo definitivo",
    (fee) => {
      const ctx = { ...input, reservations: [row], fee };
      expect(payoutPaymentStatement(month, ctx)).toMatchObject({
        isFinalBalance: false,
        missingFeeCount: 1,
      });
      expect(() => assertPayoutPaymentReady(month, ctx)).toThrow("taxa de administração");
    },
  );

  it("não mostra nem paga participação presumida", () => {
    expect(reservationSplit(row, null)).toMatchObject({ stayo: null, owner: null });
    expect(payoutPresentation([row], null)).toMatchObject({
      net: 100000,
      owner: null,
      stayo: null,
    });
    expect(
      payoutPdfReadiness({ reservations: [row], competence: month, adminFeePercent: null }),
    ).toBe(false);
    expect(payoutClosingSummary(month, ["project"], {}, [row], [], [])[0]?.state).toBe(
      "preliminar",
    );
    expect(computeStatement(month, null, [], [], []).isFinalBalance).toBe(true);
  });

  it("aplica zero confirmado, valor da ficha e exceção histórica por reserva", () => {
    const ctx = { ...input, reservations: [row] };
    expect(assertPayoutPaymentReady(month, { ...ctx, fee: "0" }).balance).toBe(100000);
    expect(assertPayoutPaymentReady(month, { ...ctx, fee: "25.00" }).balance).toBe(75000);
    const special = { ...row, notes: "[admin-pct:15]" };
    expect(reservationSplit(special, 25).owner).toBe(85000);
    expect(computeStatement(month, null, [special], [], []).isFinalBalance).toBe(true);
    expect(payoutDisplayRate([row, special], 25)).toBeNull();
    expect(payoutDisplayRate([special], null)).toBe(15);
    expect(reservationSplit({ ...row, notes: "[admin-pct:105]" }, 25).owner).toBeNull();
  });
});
