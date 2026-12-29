import { describe, expect, it } from "vitest";
import { readFinanceContract } from "./finance-contract";
import { hasCurrentFinanceContract, writeFinanceContractMarker } from "../finance-contract-version";
import {
  computeAnnualStatement,
  computeStatement,
  type StatementReservation,
} from "../payout-statement";

const complete = {
  code: "RSV-00474",
  financial_completeness: "complete",
  missing_fields: [],
  field_status: { gross: "known", cleaning: "known", channel_commission: "known" },
  values: {
    gross: { cents: 189968 },
    cleaning: { cents: 25000 },
    channel_commission: { cents: 34599 },
  },
  direct_payout: { payout_status: "not_applicable", stayo_liability_recognized: false },
};
const incomplete = {
  code: "RSV-00313",
  financial_completeness: "incomplete",
  missing_fields: ["gross", "channel_commission"],
  field_status: { gross: "unknown", cleaning: "known", channel_commission: "unknown" },
  values: { gross: { cents: null }, cleaning: { cents: 25000 } },
};
const known = {
  financial_completeness: "complete",
  missing_fields: [],
  field_status: { gross: "known", cleaning: "known", channel_commission: "known" },
  values: {
    gross: { cents: 100000 },
    cleaning: { cents: 25000 },
    channel_commission: { cents: 15000 },
  },
};
const autoConfirmed = {
  ...known,
  payout_mode: "direct_from_channel",
  direct_payout: {
    configured: true,
    proven: true,
    payout_status: "confirmed",
    owner_share_calculated: { cents: 79493 },
    owner_received_direct: { cents: 79493 },
    stayo_liability_recognized: false,
  },
};
const autoPending = {
  ...known,
  payout_mode: "direct_from_channel",
  direct_payout: {
    configured: true,
    proven: false,
    payout_status: "pending_confirmation",
    owner_share_calculated: { cents: 79493 },
    owner_received_direct: { cents: null },
    stayo_liability_recognized: false,
  },
};

const row = (
  rec: unknown,
  flow: "stayo" | "platform_auto",
  checkin = "2026-05-10",
): StatementReservation => {
  const c = readFinanceContract(rec)!;
  return {
    payout_flow: flow,
    checkin_date: checkin,
    gross_cents: c.values.gross ?? 0,
    cleaning_cents: c.values.cleaning ?? 0,
    platform_fee_cents: c.values.platform_fee ?? 0,
    owner_direct_cents: c.ownerReceivedDirect ?? 0,
    missing_amounts: c.markers,
  };
};

describe("contrato finance-v1.2", () => {
  it("lê somente data do endpoint financeiro; statement antigo não comprova conciliação", () => {
    expect(readFinanceContract({ status: "available", gross: { cents: 1 } })).toBeNull();
    expect(readFinanceContract(complete)).not.toBeNull();
  });
  it("marca a origem sem apagar observações e identifica legado sem alterar seus valores", () => {
    const noted = writeFinanceContractMarker("Observação da equipe", true);
    expect(noted).toContain("Observação da equipe");
    expect(hasCurrentFinanceContract({ notes: noted })).toBe(true);
    const legacy = writeFinanceContractMarker(noted, false);
    expect(legacy).toBe("Observação da equipe");
    const legacyRow = { central_reservation_id: "id", notes: legacy };
    expect(hasCurrentFinanceContract(legacyRow)).toBe(false);
  });
  it("campos inválidos não confirmam valor ou recebimento direto", () => {
    expect(readFinanceContract({ ...complete, field_status: [] })).toBeNull();
    const result = readFinanceContract({
      ...complete,
      values: { ...complete.values, gross: { cents: "0" } },
      direct_payout: { payout_status: "unexpected", owner_received_direct: { cents: 1000 } },
    });
    expect(result?.values.gross).toBeNull();
    expect(result?.markers).toEqual(expect.arrayContaining(["gross", "inconsistent"]));
    expect(result?.payoutStatus).toBeNull();
    expect(result?.ownerReceivedDirect).toBeNull();
  });
  it("completa: valores conhecidos, sem marcadores", () => {
    const c = readFinanceContract(complete)!;
    expect(c.values).toEqual({ gross: 189968, cleaning: 25000, platform_fee: 34599 });
    expect(c.markers).toEqual([]);
  });
  it("incompleta: desconhecido nunca vira zero e o valor conhecido é mantido", () => {
    const c = readFinanceContract(incomplete)!;
    expect(c.values.gross).toBeNull();
    expect(c.values.cleaning).toBe(25000);
    expect(c.markers).toEqual(expect.arrayContaining(["gross", "platform_fee"]));
    expect(c.inconsistencies).toEqual([]);
  });
  it("zero confirmado é valor real; classificação pendente é sinalizada", () => {
    const z = readFinanceContract({
      ...known,
      field_status: { ...known.field_status, cleaning: "confirmed_zero" },
      values: { ...known.values, cleaning: { cents: 0 } },
    })!;
    expect(z.values.cleaning).toBe(0);
    expect(z.markers).toEqual([]);
    const n = readFinanceContract({
      ...known,
      financial_completeness: "needs_classification",
      missing_fields: ["cleaning"],
      field_status: { ...known.field_status, cleaning: "needs_classification" },
      values: { ...known.values, cleaning: { cents: 0 } },
    })!;
    expect(n.markers).toEqual(["classify:cleaning"]);
    expect(n.values.cleaning).toBe(0);
  });
  it("mantém a limpeza zero do Core v1.2 em revisão mesmo com resumo completo", () => {
    const pending = {
      ...known,
      missing_fields: ["cleaning"],
      field_status: { ...known.field_status, cleaning: "needs_classification" },
      values: { ...known.values, cleaning: { cents: 0 } },
    };
    const c = readFinanceContract(pending)!;
    expect(c.inconsistencies).toEqual([]);
    expect(c.markers).toEqual(["classify:cleaning"]);
    expect(c.values.cleaning).toBe(0);
    const summary = computeStatement("2026-05", 20, [row(pending, "stayo")], [], []);
    expect(summary.isFinalBalance).toBe(false);
    expect(summary.subtotalKind).toBe("preliminary");
    expect(
      readFinanceContract({ ...pending, financial_completeness: "needs_classification" }),
    ).toEqual(c);
  });
  it("não dispensa outras divergências do resumo quando a limpeza está em revisão", () => {
    const pending = {
      ...known,
      missing_fields: ["cleaning"],
      field_status: { ...known.field_status, cleaning: "needs_classification" },
      values: { ...known.values, cleaning: { cents: 0 } },
    };
    for (const variation of [
      { missing_fields: [] },
      { missing_fields: ["cleaning", "gross"] },
      { field_status: { ...pending.field_status, gross: "unknown" } },
      { values: { ...pending.values, cleaning: { cents: null } } },
      { values: { ...pending.values, cleaning: { cents: 0.1 } } },
      { values: { ...pending.values, cleaning: { cents: 1 } } },
      { direct_payout: { payout_status: "confirmed", proven: false } },
    ]) {
      const c = readFinanceContract({ ...pending, ...variation })!;
      expect(c.markers).toContain("classify:cleaning");
      expect(c.markers).toContain("inconsistent");
    }
  });
  it("contradição é sinalizada", () => {
    const c = readFinanceContract({ ...incomplete, financial_completeness: "complete" })!;
    expect(c.markers).toContain("inconsistent");
  });
  it("automático confirmado usa o recebido; pendente não usa a participação calculada", () => {
    expect(readFinanceContract(autoConfirmed)!.ownerReceivedDirect).toBe(79493);
    const p = readFinanceContract(autoPending)!;
    expect(p.ownerReceivedDirect).toBeNull();
    expect(p.ownerShareCalculated).toBe(79493);
    expect(p.markers).toEqual(expect.arrayContaining(["owner_direct", "payout_pending"]));
  });
  it("pendente deixa o subtotal preliminar sem zerar a obrigação de reservas STAYO", () => {
    const s = computeStatement(
      "2026-05",
      20,
      [row(known, "stayo"), row(autoPending, "platform_auto")],
      [],
      [],
    );
    expect(s.directPayoutPendingCount).toBe(1);
    expect(s.subtotalKind).toBe("preliminary");
    // bruto 1000 − taxa 150 − limpeza 250 − adm 20% de 600 (120) = 480
    expect(s.balance).toBe(48000);
    expect(s.autoOwnerDirect).toBe(0);
  });
  it("pagamento parcial já realizado é descontado do saldo restante", () => {
    const s = computeStatement(
      "2026-05",
      20,
      [row(known, "stayo")],
      [],
      [{ competence: "2026-05", amount_cents: 20000 }],
    );
    expect(s.balance).toBe(28000);
    expect(s.isFinalBalance).toBe(true);
  });
  it("origem legada mantém obrigação STAYO, mas não fecha nem libera o balancete", () => {
    const legacy = {
      ...row(known, "stayo"),
      central_reservation_id: "33333333-3333-4333-8333-333333333333",
      notes: null,
    };
    const s = computeStatement("2026-05", 20, [legacy], [], []);
    expect(s.balance).toBe(48000);
    expect(s.legacyCount).toBe(1);
    expect(s.isFinalBalance).toBe(false);
  });
  it("anual inclui apenas os meses escolhidos e herda suas pendências", () => {
    const rs = [row(known, "stayo", "2026-03-02"), row(known, "stayo", "2026-12-02")];
    const closed = computeAnnualStatement(2026, 20, rs, [], [], {
      includeFuture: false,
      lastClosed: "2026-11",
    });
    expect(closed.months.map((m) => m.competence)).toHaveLength(11);
    expect(closed.totals.reservationCount).toBe(1);
    expect(closed.totals.balance).toBe(48000);
    const full = computeAnnualStatement(2026, 20, rs, [], [], {
      includeFuture: true,
      lastClosed: "2026-11",
    });
    expect(full.months).toHaveLength(12);
    expect(full.totals.reservationCount).toBe(2);
    expect(full.preliminaryMonths).toEqual([]);
    expect(full.hasForecast).toBe(true);
    expect(full.isFinalBalance).toBe(false);
  });
  it("anual soma os meses e herda o subtotal preliminar", () => {
    const rs = [
      row(known, "stayo", "2026-03-02"),
      row(autoConfirmed, "platform_auto", "2026-04-02"),
      row(autoPending, "platform_auto", "2026-05-02"),
    ];
    const a = computeAnnualStatement(2026, 20, rs, [], [], {
      includeFuture: false,
      lastClosed: "2026-11",
    });
    const sum = a.months.reduce((t, m) => t + m.statement.balance, 0);
    expect(a.totals.balance).toBe(sum);
    expect(a.totals.autoOwnerDirect).toBe(79493);
    expect(a.preliminaryMonths).toEqual(["2026-05"]);
    expect(a.isFinalBalance).toBe(false);
  });
});
