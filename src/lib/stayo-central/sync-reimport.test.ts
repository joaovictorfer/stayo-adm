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
let writeError: boolean;
let transfers: any[];
let tasks: any[];
let remoteItems: any[];
let malformedPage: boolean;

async function runSync(fresh = false) {
  const supabase = {
    rpc: vi.fn(async () => ({ data: true, error: null })),
    from: (table: string) => {
      if (table === "implementation_projects") return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: projectId, core_property_id: propertyId }, error: null }) }) }) };
      if (table === "implementation_contract_conditions") return { select: () => ({ eq: () => ({ limit: () => ({ maybeSingle: async () => ({ data: { payout_mode: "stayo" } }) }) }) }) };
      if (table === "payout_transfers" || table === "op_tasks") return { select: () => ({ eq: () => ({ limit: async () => ({ data: table === "payout_transfers" ? transfers : tasks, error: null }) }) }) };
      return {
        select: () => ({ eq: (_key: string, id: string) => ({ limit: async () => ({ data: rows.filter(r => r.implementation_id === id), error: null }) }) }),
        update: (patch: any) => ({ eq: async (_key: string, id: string) => { if (writeError) return { error: { code: "write-failed" } }; const index = rows.findIndex(r => r.central_reservation_id === id); if (index >= 0) rows[index] = { ...rows[index], ...patch }; return { error: null }; } }),
        insert: async (value: any) => { if (writeError) return { error: { code: "write-failed" } }; rows.push({ ...value, id: `local-${rows.length + 1}` }); return { error: null }; },
        delete: () => ({ eq: async (_key: string, id: string) => { rows = rows.filter(r => r.id !== id); return { error: null }; } }),
      };
    },
  };
  const handler = syncCentralReservations as unknown as (input: unknown) => Promise<any>;
  return handler({ context: { supabase, userId: "simulated-admin" }, data: { implementationId: projectId, month: "2026-10", fresh } });
}

describe("reimportação financeira isolada (somente dados simulados)", () => {
  beforeEach(() => {
    rows = []; financeBody = receivable(); statementOk = true; financeOk = true; writeError = false; transfers = []; tasks = []; remoteItems = [remote]; malformedPage = false;
    vi.clearAllMocks(); vi.stubEnv("STAYO_API_TOKEN", "synthetic-test-token");
    mocks.get.mockImplementation(async (path: string) => {
      if (path.endsWith("/statement")) return { ok: statementOk, data: { data: statement } };
      if (path.includes("/finance/receivables/")) return financeOk ? { ok: true, data: { data: financeBody } } : { ok: false, kind: "unavailable", status: 503 };
      return { ok: true, data: { data: { items: remoteItems, page: { has_more: malformedPage } } } };
    });
  });

  it("limpar e reimportar descarta valores e classificação anteriores, mantendo o mesmo registro", async () => {
    await runSync();
    const id = rows[0].id;
    rows[0] = { ...rows[0], guest_name: "Nome antigo", payout_flow: "platform_auto", owner_direct_cents: 5000, missing_amounts: ["legacy_unreconciled"] };
    await runSync(true);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id, guest_name: "Titular Simulado", payout_flow: "stayo", owner_direct_cents: 0, gross_cents: 100000, missing_amounts: [] });
  });

  it("limpar e reimportar com falha de consulta preserva os valores", async () => {
    await runSync();
    rows[0] = { ...rows[0], gross_cents: 777 };
    financeOk = false;
    await runSync(true);
    expect(rows[0].gross_cents).toBe(777);
  });

  it("reserva sem recebível no financeiro (404) não entra e sai do relatório", async () => {
    await runSync();
    expect(rows).toHaveLength(1);
    mocks.get.mockImplementation(async (path: string) => {
      if (path.endsWith("/statement")) return { ok: true, data: { data: statement } };
      if (path.includes("/finance/receivables/")) return { ok: false, kind: "not_found", status: 404 };
      return { ok: true, data: { data: { items: remoteItems, page: { has_more: false } } } };
    });
    const result = await runSync();
    expect(rows).toHaveLength(0);
    expect(result).toMatchObject({ removed: 1, imported: 0, found: 0 });
    await runSync();
    expect(rows).toHaveLength(0);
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
    const result = await runSync();
    expect(result).toMatchObject({ failed: 1, preserved: 1 });
    expect(rows[0]).toMatchObject({ gross_cents: before.gross_cents, cleaning_cents: before.cleaning_cents, platform_fee_cents: before.platform_fee_cents, missing_amounts: before.missing_amounts, notes: before.notes });
  });
  it("erro de gravação é explícito e não anuncia importação", async () => {
    writeError = true;
    expect(await runSync()).toMatchObject({ imported: 0, failed: 1, issues: [{ kind: "write", code: "Sem código", reason: expect.any(String) }] });
    expect(rows).toHaveLength(0);
  });
  it("lista incompleta interrompe o mês sem gravar nem remover", async () => {
    await runSync(); const before = structuredClone(rows); malformedPage = true;
    await expect(runSync()).rejects.toThrow("Paginação"); expect(rows).toEqual(before);
  });
  it("preserva competência com pagamento, inclusive cancelamento", async () => {
    await runSync(); const before = structuredClone(rows); transfers = [{ competence: "2026-10" }]; remoteItems = [];
    await runSync(); expect(rows).toEqual(before);
    remoteItems = [remote]; financeBody = receivable(999999);
    expect(await runSync()).toMatchObject({ protected: 1, updated: 0 }); expect(rows).toEqual(before);
  });
  it("preserva reserva com rotina concluída", async () => {
    await runSync(); const before = structuredClone(rows);
    tasks = [{ payout_reservation_id: rows[0].id, status: "concluida", completed_at: "2026-10-11T10:00:00Z" }];
    financeBody = receivable(999999); await runSync(); expect(rows).toEqual(before);
    remoteItems = []; await runSync(); expect(rows).toEqual(before);
  });
  it("campo legado ausente preserva valor salvo em vez de zerar", async () => {
    await runSync(); rows[0].notes = null; const before = rows[0].gross_cents; financeOk = false;
    mocks.get.mockImplementation(async (path: string) => path.endsWith("/statement") ? { ok: true, data: { data: { finance: { status: "unavailable" } } } } : path.includes("/finance/") ? { ok: false, kind: "unavailable" } : { ok: true, data: { data: { items: [remote], page: { has_more: false } } } });
    await runSync(); expect(rows[0].gross_cents).toBe(before); expect(rows[0].missing_amounts).toContain("gross");
  });

  it("adota o pagamento direto informado pelo STAYO APP sem pendência de modalidade", async () => {
    remoteItems = [{ ...remote, channel: "airbnb" }];
    financeBody = { ...receivable(), direct_payout: { payout_status: "confirmed", stayo_liability_recognized: false, owner_received_direct: { cents: 72000 } } };
    await runSync(); rows[0].payout_flow = "stayo"; rows[0].missing_amounts = ["payout_flow_pending"];
    const result = await runSync();
    expect(rows[0].payout_flow).toBe("platform_auto");
    expect(rows[0].missing_amounts).not.toContain("payout_flow_pending");
    expect(result.issues.filter((i: any) => i.kind === "flow")).toHaveLength(0);
  });


});
