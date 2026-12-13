import { describe, expect, it } from "vitest";
import { assertPayoutPaymentReady, payoutPaymentStatement } from "./payout-payment-readiness";
import { FINANCE_CONTRACT_VERSION, writeFinanceContractMarker } from "./finance-contract-version";
import type { PayoutFlow } from "./payout-statement";

const context = (
  missing_amounts: string[] = [],
  notes: string | null = null,
  payout_flow: PayoutFlow = "stayo",
) => ({
  fee: 20,
  reservations: [
    {
      payout_flow,
      checkin_date: "2026-10-05",
      gross_cents: 100000,
      cleaning_cents: 0,
      platform_fee_cents: 0,
      owner_direct_cents: 0,
      missing_amounts,
      central_reservation_id: "33333333-3333-4333-8333-333333333333",
      notes,
    },
  ],
  expenses: [],
  transfers: [],
});

describe("validação única do repasse", () => {
  it("preserva a obrigação válida e bloqueia valor desconhecido", () => {
    expect(payoutPaymentStatement("2026-10", context(["gross"])).balance).toBe(80000);
    expect(() => assertPayoutPaymentReady("2026-10", context(["gross"]))).toThrow("incompleto");
  });
  it("bloqueia integração anterior sem apagar o saldo calculado", () => {
    expect(payoutPaymentStatement("2026-10", context()).balance).toBe(80000);
    expect(() => assertPayoutPaymentReady("2026-10", context())).toThrow("integração anterior");
  });
  it("bloqueia inconsistência, classificação e pagamento automático pendente", () => {
    for (const marker of ["inconsistent", "classify:gross"])
      expect(() =>
        assertPayoutPaymentReady(
          "2026-10",
          context([marker], writeFinanceContractMarker(null, true)),
        ),
      ).toThrow("preliminar");
    const auto = context(
      ["payout_pending"],
      writeFinanceContractMarker(null, true),
      "platform_auto",
    );
    expect(() => assertPayoutPaymentReady("2026-10", auto)).toThrow("preliminar");
  });
  it("permite somente fechamento v1.2 final com saldo positivo", () => {
    const valid = context([], writeFinanceContractMarker(null, true));
    expect(valid.reservations[0]!.notes).toContain(FINANCE_CONTRACT_VERSION);
    expect(assertPayoutPaymentReady("2026-10", valid).balance).toBe(80000);
  });
  it("identidade pendente preserva todos os totais monetários e impede fechamento/Pix", () => {
    const ready = payoutPaymentStatement(
      "2026-10",
      context([], writeFinanceContractMarker(null, true)),
    );
    const pendingContext = context(["identity_pending"], writeFinanceContractMarker(null, true));
    const pending = payoutPaymentStatement("2026-10", pendingContext);
    for (const key of [
      "autoGross",
      "autoOwnerDirect",
      "autoAdminFee",
      "autoOwnerCalculated",
      "stayoGross",
      "platformFees",
      "cleaning",
      "adminFee",
      "ownerShare",
      "expenseTotal",
      "transferred",
      "balance",
    ] as const)
      expect(pending[key]).toBe(ready[key]);
    expect(pending.complete).toBe(true);
    expect(pending.isFinalBalance).toBe(false);
    expect(pending.pendingRecords[0]?.reasons).toContain(
      "identificação do titular pendente; nome e documento precisam da mesma origem confirmada",
    );
    expect(() => assertPayoutPaymentReady("2026-10", pendingContext)).toThrow("preliminar");
  });
  it("pagamento parcial continua descontado do saldo restante", () => {
    const valid = {
      ...context([], writeFinanceContractMarker(null, true)),
      transfers: [{ competence: "2026-10", amount_cents: 20000 }],
    };
    expect(assertPayoutPaymentReady("2026-10", valid).balance).toBe(60000);
  });
});
