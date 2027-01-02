import { describe, expect, it } from "vitest";
import { auditPortfolio, auditMatches, type AuditInput } from "./payout-audit";
import { writeFinanceContractMarker } from "./finance-contract-version";

const ref = { implementation_id: "a" };
const stay = { checkin_date: "2026-12-11", checkout_date: "2026-12-15" };
const b = {
  ...stay,
  id: "booking",
  property_id: "property",
  channel: "direta",
  status: "confirmed",
  is_block: false,
  reservation_code: "RSV-00001",
};
const row = {
  ...stay,
  ...ref,
  id: "r",
  updated_at: "v1",
  payout_flow: "stayo" as const,
  channel: b.channel,
  reservation_code: b.reservation_code,
  central_reservation_id: b.id,
  closing_source: null,
  gross_cents: 220000,
  cleaning_cents: 25000,
  platform_fee_cents: 0,
  owner_direct_cents: 0,
  manual_amounts: ["platform_fee"],
  notes: writeFinanceContractMarker("conteúdo privado", true),
  missing_amounts: [] as string[],
  guest_name: "Nome confidencial",
};
const rec = {
  id: b.id,
  reservation_id: b.id,
  property: { id: b.property_id },
  stay,
  currency: "BRL",
  reservation_status: b.status,
  financial_status: "waiting",
  channel: b.channel,
  payout_mode: "stayo_transfer",
  field_status: { gross: "known", cleaning: "known", channel_commission: "unknown" },
  financial_completeness: "incomplete",
  missing_fields: ["channel_commission"],
  values: { gross: { cents: 220000 }, cleaning: { cents: 25000 } },
  direct_payout: { payout_status: "not_applicable" },
};
const p = { id: "a", core_property_id: b.property_id, status: "ativo", owner_id: "o" };
const base: AuditInput = {
  projects: [p],
  month: "2026-12",
  bookings: [b],
  finance: [rec],
  stored: [row],
  rows: [row],
  conditions: [{ ...ref, administration_fee: 20, payout_mode: "day10_report" }],
  expenses: [],
  transfers: [],
  confirmations: [],
  accountIds: ["a"],
};
const audit = (changes: Partial<AuditInput> = {}) => auditPortfolio({ ...base, ...changes })[0]!;
const evidence = {
  ...ref,
  competence: base.month,
  reservation_id: row.id,
  reservation_updated_at: row.updated_at,
  owner_id: p.owner_id,
  core_property_id: b.property_id,
  id: "proof",
};
const unknown = { ...rec, payout_mode: "unknown" };
describe("conferência da carteira", () => {
  it("respeita taxa zero manual, sem transportar nome ou nota", () => {
    const a = audit();
    expect(a).toMatchObject({ state: "ready", balance: 156000, manual: 1, reportReady: true });
    expect(JSON.stringify(a)).not.toMatch(/confidencial|privado/);
    expect(auditMatches(a, 156001)).toBe(false);
  });
  it("não libera os relatórios de origem quando a revisão mensal está aberta", () => {
    const a = audit();
    const status = { label: "Conferir ocorrências", balance: null, closed: false };
    expect(auditMatches({ ...a, documentStatus: status }, 156000)).toBe(false);
    expect(
      auditMatches({ ...a, documentStatus: { ...status, closed: true, balance: 156000 } }, 156000),
    ).toBe(true);
  });
  it("separa vazio real, falha financeira e falta de importação", () => {
    expect(audit({ rows: [], stored: [], bookings: [], finance: [] })).toMatchObject({
      state: "empty",
      balance: null,
    });
    expect(audit({ rows: [], stored: [] })).toMatchObject({
      state: "import",
      missing: 1,
      balance: null,
    });
    expect(audit({ finance: [] })).toMatchObject({ state: "review", balance: null });
    expect(() => audit({ finance: [rec, rec] })).toThrow();
  });
  it("não sugere importar de novo em outra ficha, mês ou com datas diferentes", () => {
    for (const r of [
      { ...row, implementation_id: "outra" },
      { ...row, checkin_date: "2026-11-30" },
      { ...row, checkout_date: "2026-12-18" },
    ])
      expect(audit({ stored: [r], rows: [] })).toMatchObject({
        state: "review",
        missing: 0,
        balance: null,
      });
  });
  it("não admite coincidência pela quantidade ou pelo código", () => {
    expect(audit({ bookings: [{ ...b, id: "outro" }] })).toMatchObject({
      state: "import",
      missing: 1,
      matched: 0,
    });
  });
  it("confere centavos, moeda, imóvel e competência do recebível", () => {
    for (const f of [
      { ...rec, currency: "USD" },
      { ...rec, property: { id: "other" } },
      { ...rec, stay: { ...stay, checkin_date: "2026-12-12" } },
      { ...rec, values: { ...rec.values, cleaning: { cents: 25001 } } },
    ])
      expect(audit({ finance: [f] })).toMatchObject({ sourceMismatch: true, balance: null });
  });
  it("não inventa percentual e separa a chave Pix do relatório", () => {
    expect(audit({ conditions: [] })).toMatchObject({ state: "review", balance: null });
    expect(audit({ accountIds: [] })).toMatchObject({ state: "review", reportReady: true });
    expect(audit({ projects: [{ ...p, status: "prospect" }] }).reportReady).toBe(false);
  });
  it("protege meses com baixa e desconta só despesas do proprietário", () => {
    const expenses = [
      { ...ref, occurred_on: stay.checkin_date, amount_cents: 1000, charged_to_owner: true },
    ];
    expect(
      audit({ expenses, transfers: [{ ...ref, competence: base.month, amount_cents: 155000 }] }),
    ).toMatchObject({ balance: 0, state: "paid", toConfirm: [] });
    expect(audit({ expenses: [{ ...expenses[0]!, charged_to_owner: false }] }).balance).toBe(
      156000,
    );
  });
  it("não presume que not_applicable seja repasse pela Stayo", () => {
    const a = audit({ finance: [unknown] });
    expect(a).toMatchObject({
      state: "review",
      flowPending: true,
      balance: 156000,
      toConfirm: [{ id: row.id }],
    });
    expect(auditMatches(a, 156000)).toBe(false);
    expect(audit({ finance: [unknown], confirmations: [evidence] }).state).toBe("ready");
    for (const key of [
      "implementation_id",
      "owner_id",
      "core_property_id",
      "competence",
      "reservation_id",
      "reservation_updated_at",
    ])
      expect(
        audit({ finance: [unknown], confirmations: [{ ...evidence, [key]: "outra" }] }).state,
      ).toBe("review");
  });
  it("recebimento comprovado reduz apenas o saldo Stayo, pendência não quita", () => {
    const f = {
      ...rec,
      payout_mode: "direct_from_channel",
      direct_payout: {
        payout_status: "confirmed",
        proven: true,
        owner_received_direct: { cents: 156000 },
      },
    };
    const r = { ...row, payout_flow: "platform_auto" as const, owner_direct_cents: 156000 };
    expect(audit({ finance: [f], rows: [r], stored: [r], accountIds: [] })).toMatchObject({
      state: "ready",
      balance: 0,
    });
    expect(
      audit({
        finance: [{ ...f, direct_payout: { payout_status: "pending_confirmation" } }],
        confirmations: [evidence],
      }).sourceMismatch,
    ).toBe(true);
  });
  it("distingue cancelamento e taxa já lançada sem duplicar a hospedagem", () => {
    const bookings = [{ ...b, status: "cancelled" }];
    expect(audit({ bookings }).balance).toBeNull();
    const fee = {
      ...row,
      id: "fee",
      central_reservation_id: null,
      gross_cents: 10000,
      cleaning_cents: 0,
      closing_source: row.id,
      closing_kind: "cancellation" as const,
    };
    expect(audit({ bookings, rows: [fee] })).toMatchObject({ state: "ready", balance: 8000 });
    expect(audit({ rows: [row, { ...fee, closing_kind: "extension" }] })).toMatchObject({
      balance: 164000,
      expected: 1,
      matched: 1,
    });
  });
  it("mostra só códigos do imóvel cancelados pelo Guia, sem nomes, bloqueios ou valor original", () => {
    const cancelled = { ...b, status: "cancelled" };
    const result = audit({
      bookings: [
        { ...cancelled, guest_name: "Nome confidencial" } as typeof cancelled,
        { ...cancelled, id: "other", property_id: "other", reservation_code: "RSV-00002" },
        { ...cancelled, id: "private", reservation_code: "Nome privado" },
        { ...cancelled, id: "block", reservation_code: "RSV-00003", is_block: true },
      ],
      stored: [],
      rows: [],
    });
    expect(result).toMatchObject({ expected: 0, state: "empty", balance: null, missing: 0 });
    expect(result.cancellations).toEqual([
      {
        code: b.reservation_code,
        arrival: stay.checkin_date,
        departure: stay.checkout_date,
        state: "available",
      },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/confidencial|privado|220000|RSV-00002|RSV-00003/);
  });
  it("confere a origem da multa avulsa, permite uma única taxa e não soma a diária cancelada", () => {
    const cancelled = { ...b, status: "cancelled" };
    const fee = {
      ...row,
      id: "fee",
      central_reservation_id: null,
      closing_kind: "cancellation" as const,
      gross_cents: 10000,
      cleaning_cents: 0,
      checkout_date: stay.checkin_date,
    };
    const input = { bookings: [cancelled], stored: [], rows: [fee], finance: [] };
    const result = audit(input);
    expect(result).toMatchObject({ state: "ready", expected: 0, balance: 8000, reportReady: true });
    expect(result.cancellations[0]?.state).toBe("recorded");
    for (const changes of [
      { bookings: [] },
      { bookings: [{ ...cancelled, status: "confirmed" }] },
      { bookings: [{ ...cancelled, is_block: true }] },
      { bookings: [{ ...cancelled, property_id: "other" }] },
      { bookings: [{ ...cancelled, checkin_date: "2026-12-12" }] },
      { bookings: [{ ...cancelled, reservation_code: "RSV-00007" }] },
      { bookings: [cancelled, { ...cancelled, id: "other", property_id: "other" }] },
      { stored: [row] },
      { stored: [{ ...row, implementation_id: "other", checkin_date: "2026-11-30" }] },
      { rows: [fee, { ...fee, id: "other" }] },
      { rows: [fee, { ...fee, id: "other", implementation_id: "other" }] },
      { rows: [{ ...fee, closing_source: "missing" }] },
      { rows: [{ ...fee, reservation_code: "Conteúdo privado" }] },
      { rows: [{ ...fee, closing_kind: "no_show" as const }], bookings: [] },
    ]) {
      const invalid = audit({ ...input, ...changes });
      expect(invalid).toMatchObject({ balance: null, sourceMismatch: true, reportReady: false });
      expect(JSON.stringify(invalid)).not.toContain("Conteúdo privado");
    }
  });
  it("protege o histórico da estadia, o split e o mês pago e distingue reativação de no-show", () => {
    const bookings = [{ ...b, status: "cancelled" }];
    const cancelled = audit({ bookings });
    expect(cancelled.cancellations[0]?.state).toBe("protected");
    expect(cancelled.sourceMismatch).toBe(true);
    const settled = audit({
      bookings,
      rows: [],
      stored: [],
      transfers: [{ ...ref, competence: base.month, amount_cents: 10000 }],
    });
    expect(settled.cancellations[0]?.state).toBe("protected");
    expect(settled.state).toBe("paid");
    const fee = {
      ...row,
      id: "fee",
      central_reservation_id: null,
      closing_source: row.id,
      closing_kind: "cancellation" as const,
      gross_cents: 10000,
      cleaning_cents: 0,
    };
    expect(audit({ rows: [fee] }).reportReady).toBe(false);
    expect(
      audit({ bookings: [], stored: [{ ...row, central_reservation_id: null }], rows: [fee] }),
    ).toMatchObject({ state: "ready", balance: 8000 });
    expect(audit({ rows: [{ ...fee, closing_kind: "no_show" }] })).toMatchObject({
      state: "ready",
      balance: 8000,
    });
    const split = { ...row, payout_flow: "platform_auto" as const, owner_direct_cents: 156000 };
    const blocked = audit({ bookings, stored: [split], rows: [fee] });
    expect(blocked.cancellations[0]?.state).toBe("conflict");
    expect(blocked.reportReady).toBe(false);
  });
  it("mantém a identificação pendente mesmo com os valores e o fluxo confirmados", () => {
    const stay2 = { checkin_date: "2026-12-22", checkout_date: "2026-12-27" };
    const b2 = { ...b, ...stay2, id: "second", channel: "airbnb", reservation_code: "RSV-00002" };
    const r1 = { ...row, missing_amounts: ["identity_pending"] };
    const r2 = {
      ...row,
      ...stay2,
      id: "r2",
      central_reservation_id: b2.id,
      channel: b2.channel,
      reservation_code: b2.reservation_code,
      gross_cents: 494040,
      cleaning_cents: 30000,
      platform_fee_cents: 89978,
      manual_amounts: [],
    };
    const f2 = {
      ...unknown,
      channel: b2.channel,
      id: b2.id,
      reservation_id: b2.id,
      stay: stay2,
      values: {
        gross: { cents: 494040 },
        cleaning: { cents: 30000 },
        channel_commission: { cents: 89978 },
      },
      field_status: { ...rec.field_status, channel_commission: "known" },
      missing_fields: [],
      financial_completeness: "complete",
    };
    const result = audit({
      bookings: [b, b2],
      stored: [r1, r2],
      rows: [r1, r2],
      finance: [rec, f2],
      confirmations: [{ ...evidence, reservation_id: r2.id }],
    });
    expect(result).toMatchObject({
      balance: 455250,
      state: "review",
      issues: ["RSV-00001 · conferir titular"],
      flowPending: false,
      reportReady: false,
    });
  });
  it("aponta a limpeza divergente em vez de inferir zero a partir do canal", () => {
    const mismatch = {
      ...rec,
      values: {
        gross: { cents: 220000 },
        cleaning: { cents: 0 },
        channel_commission: { cents: 5000 },
      },
      field_status: {
        gross: "known",
        cleaning: "needs_classification",
        channel_commission: "known",
      },
      missing_fields: ["cleaning"],
      financial_completeness: "complete",
    };
    expect(audit({ finance: [mismatch] })).toMatchObject({
      state: "review",
      balance: null,
      issues: ["RSV-00001 · Limpeza a confirmar"],
    });
  });
  it("não permite declarar em lote para ficha inativa ou contrato de repasse automático", () => {
    const a = audit({ finance: [unknown], projects: [{ ...p, status: "prospect" }] });
    expect(a.toConfirm).toHaveLength(0);
    const r = { ...row, channel: "airbnb" };
    expect(
      audit({
        stored: [r],
        rows: [r],
        bookings: [{ ...b, channel: r.channel }],
        finance: [{ ...unknown, channel: r.channel }],
        conditions: [{ ...ref, administration_fee: 20, payout_mode: "platform_auto" }],
      }),
    ).toMatchObject({ sourceMismatch: true, toConfirm: [], state: "review" });
  });

  it.each([
    [0, 156000],
    [60000, 96000],
    [156000, 0],
  ])("recebimento de %i abate uma única vez", (received, balance) => {
    const revised = { ...row, closing_receipt_revision: 1, closing_received_cents: received };
    const result = audit({ rows: [revised], finance: [unknown], confirmations: [evidence] });
    expect(result).toMatchObject({
      state: "ready",
      balance,
      flowPending: false,
      toConfirm: [],
      receipts: [{ revision: 1, limit: 156000 }],
    });
  });
  it("reabre recebimento obsoleto para correção individual sem reutilizar lote", () => {
    const revised = {
      ...row,
      closing_receipt_revision: 2,
      closing_received_cents: null,
      closing_receipt_stale: true,
    };
    const result = audit({ rows: [revised], finance: [unknown], confirmations: [evidence] });
    expect(result).toMatchObject({
      state: "review",
      balance: null,
      reportReady: false,
      toConfirm: [],
      receipts: [{ revision: 2 }],
    });
  });
  it("protege a revisão e o PDF se houver crédito maior que a cota ou mudança de origem", () => {
    const revised = { ...row, closing_receipt_revision: 1, closing_received_cents: 156001 };
    expect(audit({ rows: [revised], finance: [unknown] }).reportReady).toBe(false);
    expect(audit({ rows: [{ ...revised, closing_received_cents: 1 }] }).reportReady).toBe(false);
  });
  it("distingue extratos do mesmo saldo e versões diferentes", () => {
    const x = audit(),
      y = audit({ rows: [{ ...row, updated_at: "v2" }], stored: [{ ...row, updated_at: "v2" }] });
    expect(y.balance).toBe(x.balance);
    expect(y.snapshot).not.toBe(x.snapshot);
  });
});
