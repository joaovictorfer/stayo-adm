import { describe, expect, it } from "vitest";
import { payoutPresentation, payoutHasUnresolvedFlow } from "./payout-presentation";
import { computeStatement, type StatementReservation } from "./payout-statement";

const row: StatementReservation = {
  payout_flow: "platform_auto",
  checkin_date: "2026-07-01",
  gross_cents: 100000,
  cleaning_cents: 25000,
  platform_fee_cents: 15000,
  owner_direct_cents: 48000,
};
describe("líquido das reservas e parcelas dos recebedores", () => {
  it("mostra apenas hospedagem líquida e separa STAYO de proprietário", () => {
    expect(payoutPresentation([row], 20)).toEqual({
      net: 60000,
      stayo: 12000,
      owner: 48000,
      ownerDirectConfirmed: 48000,
    });
    expect(computeStatement("2026-07", 20, [row], [], []).balance).toBe(0);
  });
  it("não desconta novamente a taxa já descontada no líquido", () => {
    expect(
      payoutPresentation([{ ...row, gross_cents: 85000, notes: "[fee-netted]" }], 20).net,
    ).toBe(60000);
  });
  it("não transforma participação calculada em pagamento confirmado", () => {
    expect(payoutPresentation([{ ...row, owner_direct_cents: 47001 }], 20)).toMatchObject({
      owner: 48000,
      ownerDirectConfirmed: 47001,
    });
    expect(
      payoutPresentation([{ ...row, missing_amounts: ["payout_pending"] }], 20)
        .ownerDirectConfirmed,
    ).toBeNull();
  });
  it("não substitui valores desconhecidos por zero", () => {
    expect(payoutPresentation([{ ...row, missing_amounts: ["gross"] }], 20)).toMatchObject({
      net: null,
      stayo: null,
      owner: null,
    });
  });
  it("modalidade pendente não apresenta zero como recebimento confirmado", () => {
    const pending = {
      ...row,
      payout_flow: "stayo" as const,
      missing_amounts: ["payout_flow_pending"],
    };
    expect(payoutPresentation([pending], 20).ownerDirectConfirmed).toBeNull();
    expect(payoutHasUnresolvedFlow([pending])).toBe(true);
    expect(payoutPresentation([pending], 20).owner).toBe(48000);
  });
  it("reserva excluída não torna recebimentos válidos desconhecidos", () => {
    const excluded = {
      ...row,
      notes: "[statement-excluded]",
      missing_amounts: ["payout_flow_pending"],
    };
    expect(payoutHasUnresolvedFlow([row, excluded])).toBe(false);
    expect(payoutPresentation([row, excluded], 20).ownerDirectConfirmed).toBe(48000);
  });
});
