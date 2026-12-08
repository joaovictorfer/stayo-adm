import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start", () => ({ createServerFn: () => {
  const builder = { middleware: () => builder, inputValidator: () => builder, handler: (handler: unknown) => handler };
  return builder;
} }));
vi.mock("@tanstack/react-start/server", () => ({ setResponseHeader: vi.fn() }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("./http.server", () => ({ createCentralHttp: () => ({ get: mocks.get }) }));

import { syncCentralReservations } from "./sync.functions";
import { hasCurrentFinanceContract } from "../finance-contract-version";

const projectId = "11111111-1111-4111-8111-111111111111";
const propertyId = "22222222-2222-4222-8222-222222222222";
const reservationId = "33333333-3333-4333-8333-333333333333";
const remote = { id: reservationId, property_id: propertyId, status: "confirmed", channel: "direta", guest_name: "Titular Simulado", checkin_date: "2026-10-07", checkout_date: "2026-10-10" };
const statement = { titular_guest: { status: "missing", name: "Titular Simulado" }, finance: { status: "available", gross: { cents: 100000 }, cleaning: { cents: 10000 }, platform_fee: { cents: 10000 } } };
const receivable = (gross: number | null = 100000) => ({ reservation_id: reservationId, financial_completeness: gross === null ? "incomplete" : "complete", missing_fields: gross === null ? ["gross"] : [],
  field_status: { gross: gross === null ? "unknown" : "known", cleaning: "known", channel_commission: "known" },
  values: { gross: { cents: gross }, cleaning: { cents: 10000 }, channel_commission: { cents: 10000 } },
  direct_payout: { payout_status: "not_applicable", stayo_liability_recognized: false } });

let rows: any[];
let financeBody: any;
let statementOk: boolean;
let financeOk: boolean;

async function runSync() {
  const supabase = {
    rpc: vi.fn(async () => ({ data: true, error: null })),
    from: (table: string) => {
      if (table === "implementation_projects") return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: projectId, core_property_id: propertyId }, error: null }) }) }) };
      if (table === "implementation_contract_conditions") return { select: () => ({ eq: () => ({ limit: () => ({ maybeSingle: async () => ({ data: { payout_mode: "stayo" } }) }) }) }) };
      return {
        select: () => ({
          in: async (_key: string, ids: string[]) => ({ data: rows.filter(r => ids.includes(r.central_reservation_id)), error: null }),
          eq: (_key: string, id: string) => ({ not: () => ({ gte: (_k: string, from: string) => ({ lt: async (_k2: string, to: string) => ({ data: rows.filter(r => r.implementation_id === id && r.checkin_date >= from && r.checkin_date < to), error: null }) }) }) }),
        }),
        update: (patch: any) => ({ eq: async (_key: string, id: string) => { const index = rows.findIndex(r => r.central_reservation_id === id); if (index >= 0) rows[index] = { ...rows[index], ...patch }; return { error: null }; } }),
        insert: async (value: any) => { rows.push({ ...value, id: `local-${rows.length + 1}` }); return { error: null }; },
        delete: () => ({ eq: async (_key: string, id: string) => { rows = rows.filter(r => r.id !== id); return { error: null }; } }),
      };
    },
  };
  const handler = syncCentralReservations as unknown as (input: unknown) => Promise<any>;
  return handler({ context: { supabase, userId: "simulated-admin" }, data: { implementationId: projectId, month: "2026-10" } });
}

describe("reimportação financeira isolada (somente dados simulados)", () => {
  beforeEach(() => {
    rows = []; financeBody = receivable(); statementOk = true; financeOk = true;
    vi.clearAllMocks(); vi.stubEnv("STAYO_API_TOKEN", "synthetic-test-token");
    mocks.get.mockImplementation(async (path: string) => {
      if (path.endsWith("/statement")) return { ok: statementOk, data: { data: statement } };
      if (path.includes("/finance/receivables/")) return financeOk ? { ok: true, data: { data: financeBody } } : { ok: false, kind: "unavailable", status: 503 };
      return { ok: true, data: { data: { items: [remote], page: { has_more: false } } } };
    });
  });

  it("importa duas vezes sem duplicar e atualiza a mesma reserva", async () => {
    expect((await runSync()).imported).toBe(1);
    expect((await runSync()).updated).toBe(1);
    expect(rows).toHaveLength(1);
    financeBody = receivable(120000);
    await runSync();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ central_reservation_id: reservationId, gross_cents: 120000 });
    expect(hasCurrentFinanceContract(rows[0])).toBe(true);
  });

  it("preserva ajuste manual e a observação da equipe", async () => {
    await runSync();
    rows[0] = { ...rows[0], gross_cents: 111111, manual_amounts: ["gross"], notes: `Conferido pela equipe\n${rows[0].notes}` };
    financeBody = receivable(160000);
    await runSync();
    expect(rows[0].gross_cents).toBe(111111);
    expect(rows[0].notes).toContain("Conferido pela equipe");
    expect(rows[0].missing_amounts).not.toContain("gross");
  });

  it("campo ausente preserva o último valor e mantém pendência explícita", async () => {
    await runSync();
    financeBody = receivable(null);
    await runSync();
    expect(rows[0].gross_cents).toBe(100000);
    expect(rows[0].missing_amounts).toContain("gross");
  });

  it("falha só do statement preserva CPF e aceita a leitura financeira v1.2 válida", async () => {
    await runSync();
    rows[0].guest_cpf = "52998224725";
    financeBody = receivable(130000); statementOk = false;
    await runSync();
    expect(rows[0]).toMatchObject({ gross_cents: 130000, guest_cpf: "52998224725" });
  });

  it("falha das consultas não perde valores, pendências nem a versão anterior", async () => {
    await runSync();
    const before = structuredClone(rows[0]);
    statementOk = false; financeOk = false;
    await runSync();
    expect(rows[0]).toMatchObject({ gross_cents: before.gross_cents, cleaning_cents: before.cleaning_cents, platform_fee_cents: before.platform_fee_cents, missing_amounts: before.missing_amounts, notes: before.notes });
  });
});
