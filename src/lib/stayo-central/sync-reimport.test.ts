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
const remote = {
  id: reservationId,
  reservation_code: null,
  external_reservation_id: null,
  is_block: false,
  cancelled_at: null,
  updated_at: "2026-10-05T12:00:00Z",
  property_id: propertyId,
  status: "confirmed",
  channel: "direta",
  guest_name: "Titular Simulado",
  checkin_date: "2026-10-07",
  checkout_date: "2026-10-10",
};
const statement = {
  reservation: { id: reservationId },
  property: { id: propertyId },
  titular_guest: {
    status: "resolved",
    name: "Titular Simulado",
    cpf: "529.982.247-25",
    document: "529.982.247-25",
    document_status: "valid_cpf",
    document_visibility: "sensitive_scope",
    identity: { version: 1, source: "reservation", source_id: reservationId },
  },
  finance: {
    status: "available",
    gross: { cents: 100000 },
    cleaning: { cents: 10000 },
    platform_fee: { cents: 10000 },
  },
};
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
const page = () => ({
  ok: true,
  data: {
    meta: { request_id: "test", api_version: "v1" },
    data: {
      items: remoteItems,
      page: { limit: 100, count: remoteItems.length, has_more: malformedPage, next_cursor: null },
    },
  },
});
let statementBody: Omit<typeof statement, "titular_guest"> & {
  titular_guest: Omit<typeof statement.titular_guest, "cpf" | "document" | "identity"> & {
    cpf: string | null;
    document: string | null;
    identity?: typeof statement.titular_guest.identity;
  };
};

function matchedRow(change: (index: number) => void) {
  return {
    match: (keys: Record<string, string>) => ({
      select: () => ({
        maybeSingle: async () => {
          if (writeError) return { error: { code: "write-failed" } };
          const index = rows.findIndex((row) =>
            Object.entries(keys).every(([key, value]) => row[key] === value),
          );
          if (index < 0) return { data: null, error: null };
          const id = rows[index].id;
          change(index);
          return { data: { id }, error: null };
        },
      }),
    }),
  };
}

async function runSync(fresh = false) {
  const supabase = {
    rpc: vi.fn(async (name: string) => ({
      data:
        name === "has_admin_role"
          ? true
          : {
              active: false,
              implementation_ids: [],
              core_property_ids: [],
              reservation_ids: [],
              central_reservation_ids: [],
              task_ids: [],
            },
      error: null,
    })),
    from: (table: string) => {
      if (table === "implementation_projects") return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: projectId, core_property_id: propertyId }, error: null }) }) }) };
      if (table === "implementation_contract_conditions") return { select: () => ({ eq: () => ({ limit: () => ({ maybeSingle: async () => ({ data: { payout_mode: "stayo" } }) }) }) }) };
      if (table === "payout_transfers" || table === "op_tasks")
        return {
          select: () => ({
            eq: () => ({
              limit: async () => ({
                data: table === "payout_transfers" ? transfers : tasks,
                count: table === "payout_transfers" ? transfers.length : tasks.length,
                error: null,
              }),
            }),
          }),
        };
      return {
        select: () => ({
          eq: (_key: string, id: string) => ({
            limit: async () => ({
              data: rows.filter((r) => r.implementation_id === id),
              count: rows.filter((r) => r.implementation_id === id).length,
              error: null,
            }),
          }),
        }),
        update: (patch: Record<string, unknown>) =>
          matchedRow((index) => {
            rows[index] = { ...rows[index], ...patch };
          }),
        insert: (value: Record<string, unknown>) => ({
          select: () => ({
            maybeSingle: async () => {
              if (writeError) return { error: { code: "write-failed" } };
              const id = `local-${rows.length + 1}`;
              rows.push({ ...value, id });
              return { data: { id }, error: null };
            },
          }),
        }),
        delete: () => matchedRow((index) => rows.splice(index, 1)),
      };
    },
  };
  const handler = syncCentralReservations as unknown as (input: unknown) => Promise<any>;
  return handler({ context: { supabase, userId: "simulated-admin" }, data: { implementationId: projectId, month: "2026-10", fresh } });
}

describe("reimportação financeira isolada (somente dados simulados)", () => {
  beforeEach(() => {
    rows = [];
    financeBody = receivable();
    statementBody = structuredClone(statement);
    statementOk = true;
    financeOk = true;
    writeError = false;
    transfers = [];
    tasks = [];
    remoteItems = [remote];
    malformedPage = false;
    vi.clearAllMocks(); vi.stubEnv("STAYO_API_TOKEN", "synthetic-test-token");
    mocks.get.mockImplementation(async (path: string) => {
      if (path.endsWith("/statement")) return { ok: statementOk, data: { data: statementBody } };
      if (path.includes("/finance/receivables/")) return financeOk ? { ok: true, data: { data: financeBody } } : { ok: false, kind: "unavailable", status: 503 };
      return page();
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

  it("404 financeiro preserva a reserva existente e suspende o fechamento", async () => {
    await runSync();
    expect(rows).toHaveLength(1);
    mocks.get.mockImplementation(async (path: string) => {
      if (path.endsWith("/statement")) return { ok: true, data: { data: statement } };
      if (path.includes("/finance/receivables/")) return { ok: false, kind: "not_found", status: 404 };
      return page();
    });
    const before = structuredClone(rows[0]);
    tasks = [{ payout_reservation_id: before.id, status: "pendente" }];
    const result = await runSync(true);
    expect(rows).toEqual([{ ...before, missing_amounts: ["inconsistent"] }]);
    expect(result).toMatchObject({
      removed: 0,
      imported: 0,
      found: 1,
      reviewUpdates: 1,
      pendingReview: 1,
    });
    expect(await runSync()).toMatchObject({ reviewUpdates: 0, pendingReview: 1 });
    rows = [];
    expect(await runSync()).toMatchObject({ imported: 0, pendingReview: 1 });
    expect(rows).toHaveLength(0);
  });

  it.each(["livre", "limpeza", "ajuste", "baixa"])(
    "finance_excluded oculta uma reserva ainda confirmada no Core · cópia local %s",
    async (history) => {
      await runSync();
      if (history === "limpeza")
        tasks = [{ payout_reservation_id: rows[0].id, status: "pendente" }];
      if (history === "ajuste") rows[0].manual_amounts = ["gross"];
      if (history === "baixa") transfers = [{ competence: "2026-10" }];
      const before = structuredClone({ rows, tasks, transfers });

      // O atributo fica na origem. O Admin vê lista vazia e, no detalhe,
      // o mesmo envelope 404 que receberia se a chave não existisse.
      const source = { ...remote, finance_excluded: true };
      remoteItems = source.finance_excluded ? [] : [remote];
      const { createCentralHttp } =
        await vi.importActual<typeof import("./http.server")>("./http.server");
      const calls: string[] = [];
      const client = createCentralHttp({
        token: "fixture",
        fetcher: async (url) => {
          const path = new URL(String(url)).pathname;
          calls.push(path);
          if (path === "/api/v1/admin/reservations") return Response.json(page().data);
          if (path === "/api/v1/admin/reservations/" + source.id && source.finance_excluded)
            return Response.json(
              { error: { code: "not_found" }, meta: page().data.meta },
              { status: 404, headers: { "X-Api-Version": "v1", "X-Request-Id": "test" } },
            );
          throw new Error("Requisição inesperada");
        },
      });
      mocks.get.mockImplementation(client.get);
      const result = await runSync(true);
      expect(result).toMatchObject({
        found: 0,
        failed: 0,
        removed: Number(history === "livre"),
        pendingReview: Number(history === "limpeza" || history === "ajuste"),
      });
      expect(calls).toEqual([
        "/api/v1/admin/reservations",
        ...(history === "livre" ? ["/api/v1/admin/reservations/" + source.id] : []),
      ]);
      expect({ rows, tasks, transfers }).toEqual({
        ...before,
        rows: history === "livre" ? [] : before.rows,
      });
      expect(source).toMatchObject({
        id: reservationId,
        status: "confirmed",
        finance_excluded: true,
      });
    },
  );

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

  it("fresh financeiro de outra reserva mantém valores e pendências anteriores", async () => {
    await runSync();
    rows[0].missing_amounts = ["gross"];
    financeBody = { ...receivable(550000), reservation_id: propertyId };
    expect(await runSync(true)).toMatchObject({ readFailures: 1, preserved: 1 });
    expect(rows[0]).toMatchObject({
      gross_cents: 100000,
      missing_amounts: ["gross", "inconsistent"],
    });
  });
  it("falha no recebível mantém valor legado conhecido e ajuste em fresh", async () => {
    await runSync();
    rows[0].gross_cents = 88000;
    rows[0].notes = null;
    financeOk = false;
    expect(await runSync(true)).toMatchObject({ readFailures: 1, preserved: 1 });
    expect(rows[0].gross_cents).toBe(88000);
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
    expect(rows[0]).toMatchObject({
      gross_cents: before.gross_cents,
      cleaning_cents: before.cleaning_cents,
      platform_fee_cents: before.platform_fee_cents,
      missing_amounts: [...before.missing_amounts, "identity_pending"],
      notes: before.notes,
    });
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
    mocks.get.mockImplementation(async (path: string) =>
      path.endsWith("/statement")
        ? { ok: true, data: { data: { finance: { status: "unavailable" } } } }
        : path.includes("/finance/")
          ? { ok: false, kind: "unavailable" }
          : page(),
    );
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

  it.each([false, true])(
    "resposta parcial preserva o conjunto salvo, inclusive fresh=%s",
    async (fresh) => {
      await runSync();
      const before = {
        guest_name: rows[0].guest_name,
        guest_cpf: rows[0].guest_cpf,
        guest_document: rows[0].guest_document,
      };
      statementBody.titular_guest = {
        ...statement.titular_guest,
        name: "Outro Nome Sintético",
        cpf: null,
        document: null,
        document_status: "missing",
      };
      financeBody = receivable(140000);
      const result = await runSync(fresh);
      expect(rows[0]).toMatchObject({
        ...before,
        gross_cents: 140000,
        missing_amounts: ["identity_pending"],
      });
      expect(result.issues).toEqual(
        expect.arrayContaining([expect.objectContaining({ kind: "identity" })]),
      );
    },
  );

  it("resposta legada não mistura seu nome com o CPF salvo", async () => {
    await runSync();
    const before = {
      guest_name: rows[0].guest_name,
      guest_cpf: rows[0].guest_cpf,
      guest_document: rows[0].guest_document,
    };
    delete statementBody.titular_guest.identity;
    statementBody.titular_guest.name = "Nome Legado Sintético";
    await runSync(true);
    expect(rows[0]).toMatchObject(before);
    expect(rows[0].missing_amounts).toContain("identity_pending");
  });

  it("pendência sobrevive à falha financeira, sem perder pendências anteriores", async () => {
    await runSync();
    rows[0].missing_amounts = ["gross", "payout_pending"];
    financeOk = false;
    statementBody.titular_guest.document_visibility = "restricted";
    await runSync(true);
    expect(rows[0].missing_amounts).toEqual(["gross", "payout_pending", "identity_pending"]);
    expect(rows[0].guest_cpf).toBe("52998224725");
  });

  it("identidade completa remove só sua pendência e troca os documentos como conjunto", async () => {
    await runSync();
    rows[0].missing_amounts = ["gross", "identity_pending"];
    financeOk = false;
    statementBody.titular_guest = {
      ...statement.titular_guest,
      name: "Estrangeiro Sintético",
      cpf: null,
      document: "TEST-PASSPORT-01",
      document_status: "non_cpf_document",
    };
    await runSync();
    expect(rows[0]).toMatchObject({
      guest_name: "Estrangeiro Sintético",
      guest_cpf: null,
      guest_document: "TEST-PASSPORT-01",
      missing_amounts: ["gross"],
    });
    statementBody = structuredClone(statement);
    await runSync();
    expect(rows[0]).toMatchObject({
      guest_name: "Titular Simulado",
      guest_cpf: "52998224725",
      guest_document: null,
      missing_amounts: ["gross"],
    });
  });

  it("resposta de outro imóvel não altera identidade, mesmo com financeiro válido", async () => {
    await runSync();
    statementBody.property.id = "44444444-4444-4444-8444-444444444444";
    statementBody.titular_guest.name = "Imóvel Diferente Sintético";
    financeBody = receivable(170000);
    await runSync();
    expect(rows[0]).toMatchObject({
      guest_name: "Titular Simulado",
      guest_cpf: "52998224725",
      gross_cents: 170000,
      missing_amounts: ["identity_pending"],
    });
  });

  it("nova reserva parcial guarda nome de origem sem documento e sinaliza pendência", async () => {
    statementBody.titular_guest = { ...statement.titular_guest, name: "", cpf: "529.982.247-25" };
    await runSync();
    expect(rows[0]).toMatchObject({
      guest_name: remote.guest_name,
      guest_cpf: null,
      guest_document: null,
      missing_amounts: ["identity_pending"],
    });
  });

  it("registro protegido atualiza identidade inteira sem consultar nem alterar valores", async () => {
    await runSync();
    tasks = [
      {
        payout_reservation_id: rows[0].id,
        status: "concluida",
        completed_at: "2026-10-11T10:00:00Z",
      },
    ];
    rows[0].missing_amounts = ["gross", "identity_pending"];
    statementBody.titular_guest = {
      ...statement.titular_guest,
      name: "Principal Sintético",
      cpf: null,
      document_status: "non_cpf_document",
      document: "TEST-FOREIGN-02",
    };
    mocks.get.mockClear();
    await runSync();
    expect(rows[0]).toMatchObject({
      guest_name: "Principal Sintético",
      guest_cpf: null,
      guest_document: "TEST-FOREIGN-02",
      gross_cents: 100000,
      missing_amounts: ["gross"],
    });
    expect(mocks.get.mock.calls.some(([path]) => String(path).includes("/finance/"))).toBe(false);
  });

  it("registro protegido parcial mantém identidade e explicita erro de gravação", async () => {
    await runSync();
    tasks = [
      {
        payout_reservation_id: rows[0].id,
        status: "concluida",
        completed_at: "2026-10-11T10:00:00Z",
      },
    ];
    statementBody.titular_guest.name = "";
    await runSync();
    expect(rows[0]).toMatchObject({
      guest_name: "Titular Simulado",
      guest_cpf: "52998224725",
      missing_amounts: ["identity_pending"],
    });
    writeError = true;
    const result = await runSync();
    expect(result.failed).toBe(1);
    expect(result.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "write" })]),
    );
  });

  it.each(["2026-10", "2026-09"])(
    "competência paga %s preserva identidade sem consultar statement",
    async (paidMonth) => {
      await runSync();
      rows[0].checkin_date = `${paidMonth}-07`;
      transfers = [{ competence: paidMonth }];
      const before = structuredClone(rows);
      mocks.get.mockClear();
      const result = await runSync(true);
      expect(rows).toEqual(before);
      expect(result).toMatchObject({ protected: 1, updated: 0 });
      expect(
        mocks.get.mock.calls.some(
          ([path]) => String(path).endsWith("/statement") || String(path).includes("/finance/"),
        ),
      ).toBe(false);
    },
  );
});
