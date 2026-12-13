import { describe, expect, it } from "vitest";
import {
  computeStatement,
  reservationSplit,
  statementPendingRecords,
  type StatementReservation,
} from "./payout-statement";

const r = (
  o: Partial<StatementReservation> & Record<string, unknown> = {},
): StatementReservation => ({
  payout_flow: "stayo",
  checkin_date: "2026-07-01",
  gross_cents: 100000,
  cleaning_cents: 25000,
  platform_fee_cents: 15000,
  owner_direct_cents: 0,
  missing_amounts: [],
  notes: null,
  ...o,
});

describe("bruto para divisão", () => {
  it("exclui limpeza e taxa uma única vez", () =>
    expect(reservationSplit(r(), 20)).toMatchObject({ base: 60000, stayo: 12000, owner: 48000 }));
  it("não desconta de novo a taxa quando o valor já é líquido", () =>
    expect(reservationSplit(r({ notes: "[fee-netted]" }), 20).base).toBe(75000));
  it("usa o percentual vigente da reserva", () =>
    expect(reservationSplit(r({ notes: "[admin-pct:15]" }), 20)).toMatchObject({
      stayo: 9000,
      owner: 51000,
      pct: 15,
    }));
  it("preserva centavos", () =>
    expect(
      reservationSplit(
        r({ gross_cents: 214746, cleaning_cents: 25000, platform_fee_cents: 9778 }),
        20,
      ),
    ).toMatchObject({ base: 179968, stayo: 35994, owner: 143974 }));
});

describe("demonstrativo", () => {
  it("reserva excluída não entra no mês, mas continua no histórico", () => {
    const s = computeStatement("2026-07", 20, [r(), r({ notes: "[statement-excluded]" })], [], []);
    expect(s.stayoCount).toBe(1);
  });
  it("recebimento direto não vira dívida da STAYO e fica pendente de comprovação", () => {
    const s = computeStatement(
      "2026-07",
      20,
      [r({ payout_flow: "platform_auto", missing_amounts: ["payout_pending"] })],
      [],
      [],
    );
    expect(s.balance).toBe(0);
    expect(s.autoOwnerUnproven).toBe(48000);
    expect(s.isFinalBalance).toBe(false);
  });
  it("lista hóspede genérico e sobreposição como pendências", () => {
    const p = statementPendingRecords([
      {
        ...r({ checkin_date: "2026-07-22" }),
        checkout_date: "2026-07-25",
        guest_name: "Rafael",
        reservation_code: "A",
      },
      {
        ...r({ checkin_date: "2026-07-22" }),
        checkout_date: "2026-07-25",
        guest_name: "Narciso",
        reservation_code: "B",
      },
      {
        ...r({ checkin_date: "2026-01-05" }),
        checkout_date: "2026-01-09",
        guest_name: "Hóspede Stays",
        reservation_code: "C",
      },
    ]);
    expect(p.map((x) => x.code)).toEqual(["A", "B", "C"]);
    expect(p[2]?.reasons).toContain("nome e documento do hóspede a recuperar");
  });
  it("sem pendências o fechamento é definitivo", () =>
    expect(computeStatement("2026-07", 20, [r()], [], []).isFinalBalance).toBe(true));
});
