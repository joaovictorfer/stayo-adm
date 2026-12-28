import { describe, expect, it } from "vitest";
import { computeStatement, previousCompetence, compactCompetences } from "./payout-statement";

const r = (o: Partial<Parameters<typeof computeStatement>[2][number]>) => ({
  payout_flow: "stayo" as const,
  checkin_date: "2026-10-05",
  gross_cents: 0,
  cleaning_cents: 0,
  platform_fee_cents: 0,
  owner_direct_cents: 0,
  ...o,
});

describe("balancete de repasse", () => {
  it("só Airbnb com repasse automático deixa o saldo zerado", () => {
    const s = computeStatement(
      "2026-10",
      20,
      [r({ payout_flow: "platform_auto", gross_cents: 420000, owner_direct_cents: 336000 })],
      [],
      [],
    );
    expect(s.balance).toBe(0);
    expect(s.status).toBe("zerado");
    expect(s.autoOwnerDirect).toBe(336000);
  });
  it("reserva direta: desconta limpeza e 20% de administração sobre a diária", () => {
    const s = computeStatement(
      "2026-10",
      20,
      [r({ gross_cents: 125000, cleaning_cents: 25000 })],
      [],
      [],
    );
    expect(s.adminFee).toBe(20000);
    expect(s.balance).toBe(80000);
    expect(s.status).toBe("a_repassar");
  });
  it("despesa do mês e repasse já feito reduzem o saldo", () => {
    const s = computeStatement(
      "2026-10",
      20,
      [r({ gross_cents: 125000, cleaning_cents: 25000 })],
      [{ occurred_on: "2026-10-14", amount_cents: 15000, charged_to_owner: true }],
      [{ competence: "2026-10", amount_cents: 30000 }],
    );
    expect(s.balance).toBe(35000);
  });
  it("despesa sem reserva STAYO vira saldo a compensar", () => {
    const s = computeStatement(
      "2026-10",
      20,
      [],
      [{ occurred_on: "2026-10-02", amount_cents: 20000, charged_to_owner: true }],
      [],
    );
    expect(s.balance).toBe(-20000);
    expect(s.status).toBe("a_compensar");
  });
  it("ignora lançamentos de outros meses", () => {
    const s = computeStatement(
      "2026-10",
      20,
      [r({ checkin_date: "2026-09-30", gross_cents: 99900 })],
      [{ occurred_on: "2026-11-01", amount_cents: 500, charged_to_owner: true }],
      [],
    );
    expect(s.balance).toBe(0);
  });
  it("competência padrão é o mês anterior", () => {
    expect(previousCompetence(new Date("2026-11-08T12:00:00Z"))).toBe("2026-10");
    expect(previousCompetence(new Date("2026-01-03T12:00:00Z"))).toBe("2025-12");
  });
  it("compacta meses consecutivos sem esconder lacunas", () => {
    expect(
      compactCompetences(["2026-03-01", "2026-01", "2026-02", "2026-05"].map((x) => x.slice(0, 7))),
    ).toBe("janeiro–março; maio");
  });
  it("valor ausente no Guia deixa o saldo provisório, não zerado de verdade", () => {
    const s = computeStatement(
      "2026-10",
      20,
      [
        r({
          checkin_date: "2026-10-10",
          gross_cents: 0,
          missing_amounts: ["gross", "cleaning", "platform_fee"],
        }),
      ],
      [],
      [],
    );
    expect(s.incompleteCount).toBe(1);
    expect(s.complete).toBe(false);
  });
  it("reservas com todos os valores mantêm o saldo completo", () => {
    const s = computeStatement(
      "2026-10",
      20,
      [r({ checkin_date: "2026-10-10", gross_cents: 10000 })],
      [],
      [],
    );
    expect(s.complete).toBe(true);
  });
});

import { computeAnnualStatement } from "./payout-statement";
describe("informe anual", () => {
  const res = [
    r({ checkin_date: "2026-03-05", gross_cents: 125000, cleaning_cents: 25000 }),
    r({ checkin_date: "2026-12-20", gross_cents: 50000 }),
  ];
  const tr = [{ competence: "2026-03", amount_cents: 80000 }];
  it("soma anual é a soma dos meses", () => {
    const a = computeAnnualStatement(2026, 20, res, [], tr, {
      includeFuture: true,
      lastClosed: "2026-11",
    });
    expect(a.months).toHaveLength(12);
    expect(a.totals.reservationCount).toBe(2);
    expect(a.totals.ownerShare).toBe(80000 + 40000);
    expect(a.totals.transferred).toBe(80000);
  });
  it("meses depois do último fechado são previstos", () => {
    const a = computeAnnualStatement(2026, 20, res, [], tr, {
      includeFuture: true,
      lastClosed: "2026-11",
    });
    expect(a.months.find((m) => m.competence === "2026-12")?.forecast).toBe(true);
    expect(a.months.find((m) => m.competence === "2026-11")?.forecast).toBe(false);
  });
  it("só meses fechados exclui os futuros", () => {
    const a = computeAnnualStatement(2026, 20, res, [], tr, {
      includeFuture: false,
      lastClosed: "2026-11",
    });
    expect(a.months).toHaveLength(11);
    expect(a.totals.reservationCount).toBe(1);
  });
});

describe("recebimento do proprietário em reserva administrada", () => {
  const reservation = r({
    central_reservation_id: "11111111-1111-4111-8111-111111111111",
    notes: "[finance-contract:finance-v1.2.0-2026-12-08]",
    gross_cents: 250000,
    cleaning_cents: 30000,
    platform_fee_cents: 20000,
    closing_receipt_revision: 1,
    closing_received_cents: 65000,
  });
  const close = (changes: Partial<typeof reservation> = {}) =>
    computeStatement("2026-10", 20, [{ ...reservation, ...changes }], [], []);

  it("deduz o recebimento uma vez sem alterar o contrato, a comissão nem as baixas", () => {
    const s = close();
    expect(s).toMatchObject({
      isFinalBalance: true,
      ownerShare: 160000,
      adminFee: 40000,
      receivedOutside: 65000,
      autoOwnerDirect: 0,
      transferred: 0,
      balance: 95000,
    });
    for (const cents of [0, null, 160000])
      expect(close({ closing_received_cents: cents })).toMatchObject({
        isFinalBalance: true,
        receivedOutside: cents ?? 0,
        balance: 160000 - (cents ?? 0),
      });
    expect(close({ missing_amounts: ["identity_pending"] })).toMatchObject({
      isFinalBalance: false,
      receivedOutside: 65000,
      balance: 95000,
    });
    expect(close({ closing_kind: "note" }).balance).toBe(95000);
  });
  it("mantém a competência, o arredondamento e os demais lançamentos independentes", () => {
    const rows = [
      { ...reservation, notes: reservation.notes + " [admin-pct:15]" },
      r({ closing_kind: "extension", gross_cents: 30000 }),
      r({ payout_flow: "platform_auto", gross_cents: 100000, owner_direct_cents: 80000 }),
      { ...reservation, checkin_date: "2026-11-02" },
    ];
    const before = structuredClone(rows);
    const annual = computeAnnualStatement(
      2026,
      20,
      rows,
      [{ occurred_on: "2026-10-04", amount_cents: 4000, charged_to_owner: true }],
      [{ competence: "2026-10", amount_cents: 30000 }],
      { includeFuture: false, lastClosed: "2026-10" },
    );
    expect(annual.totals).toMatchObject({
      ownerShare: 194000,
      receivedOutside: 65000,
      autoOwnerDirect: 80000,
      transferred: 30000,
      balance: 95000,
    });
    expect(annual.isFinalBalance).toBe(true);
    expect(rows).toEqual(before);
    expect(close({ gross_cents: 50001, closing_received_cents: 1 }).balance).toBe(0);
  });
  it("recusa valor inválido, sobreposição com fluxo automático e declaração em ajuste", () => {
    const invalid: Partial<typeof reservation>[] = [
      { closing_received_cents: -1 },
      { closing_received_cents: 160001 },
      { closing_received_cents: 0.5 },
      { owner_direct_cents: 1 },
      { central_reservation_id: null },
      { payout_flow: "platform_auto", owner_direct_cents: 160000 },
      { closing_kind: "extension" },
      { closing_kind: "extra", closing_received_cents: 0 },
      { closing_kind: "no_show" },
      { closing_kind: "cancellation" },
      { missing_amounts: ["gross"] },
    ];
    for (const changes of invalid) {
      const s = close(changes);
      expect(s).toMatchObject({
        isFinalBalance: false,
        invalidReceiptCount: 1,
        receivedOutside: 0,
      });
      expect(s.pendingRecords[0]?.reasons.join(" ")).toContain(
        "recebimento declarado incompatível",
      );
    }
  });
  it("exige reconferência quando a declaração perde validade, inclusive se o valor já foi retirado da projeção", () => {
    for (const amount of [null, 0, 65000]) {
      const s = close({ closing_received_cents: amount, closing_receipt_stale: true });
      expect(s).toMatchObject({
        invalidReceiptCount: 1,
        isFinalBalance: false,
        receivedOutside: 0,
      });
      expect(s.pendingRecords[0]?.reasons.join(" ")).toContain("confira novamente");
    }
  });
});
