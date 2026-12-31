import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Tables } from "@/integrations/supabase/types";
import type { StatementReservation } from "../payout-statement";

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      middleware: () => builder,
      inputValidator: () => builder,
      handler: (handler: unknown) => handler,
    };
    return builder;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({ setResponseHeader: vi.fn() }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("./http.server", () => ({ createCentralHttp: () => ({ get: mocks.get }) }));

import {
  importCentralOwners,
  syncCentralReservations,
  syncCentralReservationsYear,
  syncUpcomingReservations,
} from "./sync.functions";
import { runUpcomingSync, syncProjectMonth } from "./sync.server";
import {
  CENTRAL_CANCELLED_OR_BLOCKED,
  computeStatement,
  isCentralCancelledOrBlocked,
  isStatementExcluded,
  RECEIVABLE_UNAVAILABLE,
} from "../payout-statement";
import { assertPayoutPaymentReady } from "../payout-payment-readiness";
import { hasCurrentFinanceContract } from "../finance-contract-version";

const projectId = "11111111-1111-4111-8111-111111111111";
const propertyId = "22222222-2222-4222-8222-222222222222";
const linkedProperty = {
  ok: true,
  data: { data: { id: propertyId, name: "Casa teste", status: "active" } },
};
const reservationId = "33333333-3333-4333-8333-333333333333";
const remote = {
  id: reservationId,
  property_id: propertyId,
  status: "confirmed",
  is_block: false,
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
const receivable = (gross: number | null = 100000) => ({
  id: reservationId,
  property: { id: propertyId },
  currency: "BRL",
  channel: remote.channel,
  reservation_status: "confirmed",
  financial_status: "waiting",
  payout_mode: "stayo_transfer",
  stay: { checkin_date: remote.checkin_date, checkout_date: remote.checkout_date },
  reservation_id: reservationId,
  financial_completeness: gross === null ? "incomplete" : "complete",
  missing_fields: gross === null ? ["gross"] : [],
  field_status: {
    gross: gross === null ? "unknown" : "known",
    cleaning: "known",
    channel_commission: "known",
  },
  values: {
    gross: { cents: gross },
    cleaning: { cents: 10000 },
    channel_commission: { cents: 10000 },
  },
  direct_payout: { payout_status: "not_applicable", stayo_liability_recognized: false },
});

type TestRow = StatementReservation &
  Pick<
    Tables<"payout_reservations">,
    "id" | "implementation_id" | "guest_name" | "missing_amounts"
  > &
  Partial<
    Pick<
      Tables<"payout_reservations">,
      "updated_at" | "manual_amounts" | "guest_cpf" | "guest_document"
    >
  >;

let rows: TestRow[];
function currentRow(data = rows) {
  const [row] = data;
  if (!row) throw new Error("Era esperada uma estadia na simulação.");
  return row;
}
let financeBody: unknown;
let statementOk: boolean;
let financeOk: boolean;
let finance404: boolean;
let truncated: string | null;
let schemaIssue: { table: string; code: string } | null;
let adjustmentHistory: {
  reservation_id: string;
  item_id?: string;
  revision?: number;
  kind?: string;
  voided?: boolean;
}[];
let receiptHistory: { reservation_id: string }[];
let enrolled: { implementation_id: string; core_property_id: string }[];
let projectStatus: string;
let operationalStatus: string;
let updates: Record<string, unknown>[];
let writeError: boolean;
let transfers: Pick<Tables<"payout_transfers">, "competence">[];
let tasks: Array<
  Pick<Tables<"op_tasks">, "payout_reservation_id" | "status"> & { completed_at?: string }
>;
let remoteItems: (typeof remote & { web_checkin_status?: string })[];
let malformedPage: boolean;
let statementBody: Omit<typeof statement, "titular_guest"> & {
  titular_guest: Omit<typeof statement.titular_guest, "cpf" | "document" | "identity"> & {
    cpf: string | null;
    document: string | null;
    document_type?: string;
    identity?: typeof statement.titular_guest.identity & {
      approved_checkin?: boolean;
      reason?: string;
    };
  };
};

function createSupabase() {
  const history = (table: string, data: unknown[]) => ({
    data,
    count: data.length + Number(truncated === table),
    error:
      schemaIssue?.table === table
        ? { code: schemaIssue.code, message: `relation "public.${table}" does not exist` }
        : null,
  });
  const write = (patch: Record<string, unknown> | null) => ({
    match: (scope: Record<string, unknown>) => ({
      select: () => ({
        single: async () => {
          const index = rows.findIndex((row) => row.id === scope["id"]);
          const row = rows[index];
          if ("updated_at" in scope && scope["updated_at"] !== row?.updated_at)
            return { error: { code: "PGRST116" } };
          if (writeError || !row) return { error: { code: "write-failed" } };
          expect(scope).toMatchObject({
            implementation_id: projectId,
            central_reservation_id: row.central_reservation_id,
            checkin_date: row.checkin_date,
          });
          if (patch) updates.push(patch);
          if (patch) rows[index] = { ...row, ...patch };
          else {
            expect(scope["manual_amounts"]).toBe("{}");
            rows.splice(index, 1);
          }
          return { data: { id: row.id }, error: null };
        },
      }),
    }),
  });
  return {
    rpc: vi.fn(async () => ({ data: true, error: null })),
    from: vi.fn().mockImplementation((table: string) => {
      if (table === "implementation_projects") {
        const project = {
          id: projectId,
          core_property_id: propertyId,
          nickname: "Casa teste",
          status: projectStatus,
          operational_status: operationalStatus,
          unit: null,
          condominium_name: null,
        };
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: project, error: null }),
            }),
            not: async () => history(table, [project]),
          }),
        };
      }
      if (table === "payout_sync_enrollments")
        return {
          select: () => ({
            eq: async (k: string, v: boolean) => {
              expect([k, v]).toEqual(["enabled", true]);
              return history(table, enrolled);
            },
          }),
        };
      if (table === "implementation_contract_conditions")
        return {
          select: () => ({
            eq: () => ({
              limit: () => ({ maybeSingle: async () => ({ data: { payout_mode: "stayo" } }) }),
            }),
          }),
        };
      return {
        select: (_columns: string, opts: unknown) => {
          expect(opts).toEqual({ count: "exact" });
          return {
            gte: (_k: string, from: string) => ({
              lte: (_k: string, to: string) => ({
                order: () => ({
                  range: async (start: number, end: number) => {
                    const period = rows.filter(
                      (r) => r.checkin_date >= from && r.checkin_date <= to,
                    );
                    return { ...history(table, period), data: period.slice(start, end + 1) };
                  },
                }),
              }),
            }),
            in: (key: string, ids: string[]) => {
              if (table === "payout_reservations") {
                expect(key).toBe("central_reservation_id");
                return {
                  limit: async () =>
                    history(
                      table,
                      rows.filter(
                        (r) => r.central_reservation_id && ids.includes(r.central_reservation_id),
                      ),
                    ),
                };
              }
              expect(key).toBe("reservation_id");
              const source =
                table === "payout_receipt_revisions" ? receiptHistory : adjustmentHistory;
              return {
                limit: async () =>
                  history(
                    table,
                    source.filter((h) => ids.includes(h.reservation_id)),
                  ),
              };
            },
            eq: (key: string, id: string) => {
              expect([key, id]).toEqual(["implementation_id", projectId]);
              const data =
                table === "payout_closing_items"
                  ? adjustmentHistory
                  : table === "payout_transfers"
                    ? transfers
                    : table === "op_tasks"
                      ? tasks
                      : rows.filter((r) => r.implementation_id === id);
              return { limit: async () => history(table, data) };
            },
          };
        },
        update: write,
        insert: async (value: Omit<TestRow, "id">) => {
          if (writeError) return { error: { code: "write-failed" } };
          rows.push({ ...value, id: `local-${rows.length + 1}` });
          return { error: null };
        },
        delete: () => write(null),
      };
    }),
  };
}

async function runSync(fresh = false, month = "2026-10") {
  const supabase = createSupabase();
  const input = {
    context: { supabase, userId: "simulated-admin" },
    data: { implementationId: projectId, month, fresh },
  };
  const result = await syncCentralReservations(input);
  if (!result.ok) throw new Error(result.reason);
  return result;
}

async function runJob(today = "2026-10-12") {
  return runUpcomingSync({ supabase: createSupabase() }, { get: mocks.get }, today, 1);
}

describe("reimportação financeira isolada (somente dados simulados)", () => {
  beforeEach(() => {
    rows = [];
    financeBody = receivable();
    statementBody = structuredClone(statement);
    statementOk = true;
    financeOk = true;
    finance404 = false;
    truncated = null;
    schemaIssue = null;
    adjustmentHistory = [];
    receiptHistory = [];
    enrolled = [];
    projectStatus = "ativo";
    operationalStatus = "operacao";
    updates = [];
    writeError = false;
    transfers = [];
    tasks = [];
    remoteItems = [remote];
    malformedPage = false;
    vi.clearAllMocks();
    vi.stubEnv("STAYO_API_TOKEN", "synthetic-test-token");
    mocks.get.mockImplementation(
      async (path: string, _schema?: unknown, query?: Record<string, string>) => {
        if (path.startsWith("/admin/properties/")) return linkedProperty;
        const page = (items: unknown[]) => ({
          ok: true,
          data: {
            data: {
              items,
              page: { limit: 100, count: items.length, next_cursor: null, has_more: false },
            },
          },
        });
        if (path === "/admin/properties") return page([linkedProperty.data.data]);
        if (path === "/finance/receivables")
          return page(
            finance404 || !query?.["from"]?.startsWith(remote.checkin_date.slice(0, 7))
              ? []
              : [financeBody],
          );
        if (path.endsWith("/statement")) return { ok: statementOk, data: { data: statementBody } };
        if (path.includes("/finance/receivables/") && finance404)
          return { ok: false, kind: "not_found", status: 404 };
        if (path.includes("/finance/receivables/"))
          return financeOk
            ? { ok: true, data: { data: financeBody } }
            : { ok: false, kind: "unavailable", status: 503 };
        return {
          ok: true,
          data: {
            data: {
              items: remoteItems,
              page: {
                limit: 100,
                count: remoteItems.length,
                next_cursor: null,
                has_more: malformedPage,
              },
            },
          },
        };
      },
    );
  });

  it("preserva a taxa zero confirmada, usa a limpeza financeira e mantém a identidade pendente em separado", async () => {
    await runSync();
    Object.assign(currentRow(), {
      manual_amounts: ["platform_fee"],
      platform_fee_cents: 0,
      missing_amounts: ["identity_pending"],
    });
    statementBody.titular_guest.cpf = null;
    statementBody.titular_guest.document = null;
    statementBody.finance.cleaning.cents = 7500;
    financeBody = {
      ...receivable(),
      field_status: { ...receivable().field_status, channel_commission: "unknown" },
      values: { ...receivable().values, channel_commission: null },
      financial_completeness: "incomplete",
      missing_fields: ["channel_commission"],
    };
    await runSync(true);
    expect(currentRow()).toMatchObject({
      platform_fee_cents: 0,
      cleaning_cents: 10000,
      manual_amounts: ["platform_fee"],
      missing_amounts: ["identity_pending"],
    });
    expect(computeStatement("2026-10", 20, rows, [], [])).toMatchObject({
      balance: 72000,
      isFinalBalance: false,
      complete: true,
    });
  });
  it("limpar e reimportar descarta valores e classificação anteriores, mantendo o mesmo registro", async () => {
    await runSync();
    const id = currentRow().id;
    rows[0] = {
      ...currentRow(),
      guest_name: "Nome antigo",
      payout_flow: "platform_auto",
      owner_direct_cents: 5000,
      missing_amounts: ["legacy_unreconciled"],
    };
    await runSync(true);
    expect(rows).toHaveLength(1);
    expect(currentRow()).toMatchObject({
      id,
      guest_name: "Titular Simulado",
      payout_flow: "stayo",
      owner_direct_cents: 0,
      gross_cents: 100000,
      missing_amounts: [],
    });
  });

  it("limpar e reimportar com falha de consulta preserva os valores", async () => {
    await runSync();
    rows[0] = { ...currentRow(), gross_cents: 777 };
    financeOk = false;
    await runSync(true);
    expect(currentRow().gross_cents).toBe(777);
  });

  it.each([false, true])(
    "mantém estadia, ajustes e ID no 404 sem computar repasse (fresh=%s)",
    async (fresh) => {
      await runSync();
      const saved = currentRow();
      saved.manual_amounts = ["gross"];
      saved.gross_cents = 123456;
      saved.notes += "\nAnotação do operador";
      saved.missing_amounts = ["cleaning"];
      tasks = [{ payout_reservation_id: saved.id, status: "pendente" }];
      finance404 = true;
      const result = await runSync(fresh);
      expect(result).toMatchObject({
        found: 1,
        updated: 1,
        failed: 1,
        preserved: 1,
        removed: 0,
        issues: [{ kind: "finance", reason: expect.stringMatching(/404/) }],
      });
      expect(rows).toMatchObject([
        { ...saved, missing_amounts: ["cleaning", RECEIVABLE_UNAVAILABLE] },
      ]);
      await runSync(fresh);
      expect(rows).toMatchObject([
        { ...saved, missing_amounts: ["cleaning", RECEIVABLE_UNAVAILABLE] },
      ]);
      expect(isStatementExcluded(currentRow())).toBe(true);
      expect(computeStatement("2026-10", 25, rows, [], [])).toMatchObject({
        stayoCount: 0,
        ownerShare: 0,
        isFinalBalance: false,
      });
      finance404 = false;
      financeBody = receivable(140000);
      await runSync(fresh);
      expect(currentRow()).toMatchObject({
        id: saved.id,
        missing_amounts: [],
        gross_cents: 123456,
      });
      expect(currentRow().notes).toContain("Anotação do operador");
      expect(isStatementExcluded(currentRow())).toBe(false);
    },
  );

  it("importa uma única estadia nova mesmo sem recebível e recupera após a limpeza", async () => {
    finance404 = true;
    const context = { supabase: createSupabase() };
    const result = await runUpcomingSync(context, { get: mocks.get }, "2026-10-01", 1);
    expect(result).toMatchObject({ imported: 1, found: 1, removed: 0, failed: 1 });
    expect(currentRow()).toMatchObject({
      central_reservation_id: reservationId,
      missing_amounts: [RECEIVABLE_UNAVAILABLE],
    });
    const id = currentRow().id;
    tasks = [{ payout_reservation_id: id, status: "concluida" }];
    await runSync();
    expect(rows).toHaveLength(1);
    finance404 = false;
    await runSync();
    expect(rows).toHaveLength(1);
    expect(currentRow()).toMatchObject({ id, gross_cents: 100000, missing_amounts: [] });
  });

  it("404 seguido de falha ou resposta inválida mantém a pendência e a exclusão manual", async () => {
    await runSync();
    currentRow().notes += "\n[statement-excluded]";
    finance404 = true;
    await runSync(true);
    const unavailable = structuredClone(rows);
    finance404 = false;
    financeOk = false;
    await runSync(true);
    expect(rows).toEqual(unavailable);
    financeOk = true;
    for (const body of [
      { ...receivable(999999), reservation_id: projectId },
      { ...receivable(999999), property_id: projectId },
      { ...receivable(999999), property: { id: projectId } },
      receivable(null),
      {},
    ]) {
      financeBody = body;
      expect((await runSync(true)).failed).toBeGreaterThan(0);
      expect(rows).toEqual(unavailable);
    }
    financeBody = receivable(110000);
    await runSync();
    expect(currentRow()).toMatchObject({ gross_cents: 110000, missing_amounts: [] });
    expect(isStatementExcluded(currentRow())).toBe(true);
  });

  it("uma lista vazia sem cancelamento explícito não apaga a estadia", async () => {
    await runSync();
    const before = structuredClone(rows);
    remoteItems = [];
    expect(await runSync(true)).toMatchObject({ failed: 1, preserved: 1, removed: 0 });
    expect(rows).toMatchObject([{ ...before[0], missing_amounts: ["inconsistent"] }]);
    expect(computeStatement("2026-10", 25, rows, [], []).isFinalBalance).toBe(false);
    remoteItems = [remote];
    await runSync();
    expect(currentRow()).toMatchObject({ id: currentRow(before).id, missing_amounts: [] });
  });

  it("mantém o vínculo até o mês de destino ser confirmado e resguarda o destino pago", async () => {
    await runSync();
    const saved = structuredClone(currentRow());
    remoteItems = [{ ...remote, checkin_date: "2026-11-08", checkout_date: "2026-11-11" }];
    financeBody = {
      ...receivable(),
      stay: { checkin_date: "2026-11-08", checkout_date: "2026-11-11" },
    };
    transfers = [{ competence: "2026-11" }];
    expect(await runSync()).toMatchObject({ preserved: 1, removed: 0 });
    expect(await runSync(true, "2026-11")).toMatchObject({ protected: 1 });
    expect(rows).toMatchObject([{ ...saved, missing_amounts: ["inconsistent"] }]);
    expect(computeStatement("2026-10", 25, rows, [], []).isFinalBalance).toBe(false);
    transfers = [];
    expect(await runSync(false, "2026-11")).toMatchObject({ updated: 1, removed: 0 });
    expect(currentRow()).toMatchObject({
      id: saved.id,
      checkin_date: "2026-11-08",
      missing_amounts: [],
    });
  });

  it("mudança de mês preserva o ajuste manual e exige revisão até a confirmação", async () => {
    await runSync();
    const id = currentRow().id;
    currentRow().gross_cents = 250000;
    currentRow().manual_amounts = ["gross"];
    remoteItems = [{ ...remote, checkin_date: "2026-11-08", checkout_date: "2026-11-11" }];
    financeBody = {
      ...receivable(),
      stay: { checkin_date: "2026-11-08", checkout_date: "2026-11-11" },
    };
    expect(await runSync()).toMatchObject({ kept: 1, removed: 0 });
    expect(currentRow()).toMatchObject({
      id,
      gross_cents: 250000,
      missing_amounts: ["inconsistent"],
    });
    expect(computeStatement("2026-10", 25, rows, [], []).isFinalBalance).toBe(false);
    await runSync(false, "2026-11");
    expect(currentRow()).toMatchObject({ id, gross_cents: 250000, missing_amounts: [] });
  });

  it.each([
    { state: { status: "cancelled" }, task: "em_andamento", fresh: false },
    { state: { status: "cancelled" }, task: "concluida", fresh: true },
    { state: { is_block: true }, task: "em_andamento", fresh: true },
    { state: { is_block: true }, task: "concluida", fresh: false },
  ])(
    "preserva a rotina e bloqueia fechamento e Pix a partir de uma reserva sem pendências %o",
    async ({ state, task, fresh }) => {
      await runSync();
      const saved = structuredClone(currentRow());
      expect(saved.missing_amounts).toEqual([]);
      const context = { fee: 20, reservations: rows, expenses: [], transfers: [] };
      expect(assertPayoutPaymentReady("2026-10", context).balance).toBe(64000);
      tasks = [{ payout_reservation_id: saved.id, status: task }];
      remoteItems = [{ ...remote, ...state }];
      expect(await runSync(fresh)).toMatchObject({ protected: 1, failed: 0, removed: 0 });
      expect(rows).toMatchObject([{ ...saved, missing_amounts: [CENTRAL_CANCELLED_OR_BLOCKED] }]);
      expect(computeStatement("2026-10", 20, rows, [], [])).toMatchObject({
        stayoCount: 0,
        balance: 0,
        isFinalBalance: false,
        pendingRecords: [{ guest: "", reasons: [expect.stringMatching(/cancelada ou bloqueada/)] }],
      });
      expect(() => assertPayoutPaymentReady("2026-10", context)).toThrow(/canceladas/);
      const before = structuredClone(rows);
      await runSync(fresh);
      expect(rows).toEqual(before);
      expect(tasks).toEqual([{ payout_reservation_id: saved.id, status: task }]);
    },
  );

  it("não confunde ausência ou outro identificador com cancelamento, nem altera mês pago", async () => {
    await runSync();
    tasks = [{ payout_reservation_id: currentRow().id, status: "em_andamento" }];
    const before = structuredClone(rows);
    remoteItems = [{ ...remote, id: projectId, status: "cancelled" }];
    await runSync(true);
    expect(isCentralCancelledOrBlocked(currentRow())).toBe(false);
    transfers = [{ competence: "2026-10" }];
    remoteItems = [{ ...remote, status: "cancelled" }];
    await runSync(true);
    expect(rows).toEqual(before);
  });

  it("preserva o vínculo histórico de extras na reimportação de uma reserva cancelada", async () => {
    await runSync();
    const saved = structuredClone(currentRow());
    adjustmentHistory = [{ reservation_id: saved.id }];
    remoteItems = [{ ...remote, status: "cancelled" }];
    expect(await runSync(true)).toMatchObject({ kept: 1, removed: 0, failed: 0 });
    expect(rows).toMatchObject([{ ...saved, missing_amounts: [CENTRAL_CANCELLED_OR_BLOCKED] }]);
  });

  it.each(["extension", "extra"])(
    "preserva a base com %s até estorno da última revisão, inclusive no job e na reimportação forçada",
    async (kind) => {
      await runSync();
      const saved = structuredClone(currentRow());
      const item = {
        reservation_id: saved.id,
        kind,
        item_id: "item-1",
        revision: 1,
        voided: false,
      };
      adjustmentHistory = [item];
      expect(await runJob()).toMatchObject({ failed: 0, updated: 0 });
      financeBody = receivable(115000);
      expect(await runJob()).toMatchObject({ failed: 1, preserved: 1, updated: 0 });
      expect(currentRow()).toMatchObject({ ...saved, missing_amounts: ["inconsistent"] });
      expect(computeStatement("2026-10", 20, rows, [], []).isFinalBalance).toBe(false);
      const previous = structuredClone(rows);
      expect(await runSync(true)).toMatchObject({ failed: 1, updated: 0 });
      expect(rows).toEqual(previous);
      adjustmentHistory = [
        { ...item, revision: 2, voided: true },
        { ...item, item_id: "item-2", kind: "note" },
        item,
      ];
      expect(await runSync()).toMatchObject({ failed: 0, updated: 1 });
      expect(currentRow()).toMatchObject({
        id: saved.id,
        gross_cents: 115000,
        missing_amounts: [],
      });
    },
  );

  it.each(["checkout", "cleaning", "channel_commission", "flow"])(
    "exige conferir extra vigente mesmo sem aumento do bruto ao alterar %s",
    async (change) => {
      remoteItems = [{ ...remote, channel: "airbnb" }];
      const original = { ...receivable(), channel: "airbnb" };
      financeBody = original;
      await runSync();
      const saved = structuredClone(currentRow());
      const item = {
        reservation_id: saved.id,
        kind: "extra",
        item_id: "x",
        revision: 1,
        voided: false,
      };
      adjustmentHistory = [item, { ...item, item_id: "y", revision: 2, voided: true }];
      if (change === "checkout") {
        const checkout_date = "2026-10-12";
        remoteItems = [{ ...remote, channel: "airbnb", checkout_date }];
        financeBody = { ...original, stay: { ...original.stay, checkout_date } };
      } else if (change === "flow")
        financeBody = {
          ...original,
          payout_mode: "direct_from_channel",
          direct_payout: {
            payout_status: "confirmed",
            proven: true,
            owner_received_direct: { cents: 64000 },
          },
        };
      else financeBody = { ...original, values: { ...original.values, [change]: { cents: 5000 } } };
      const result = await runSync();
      expect(result).toMatchObject({ failed: 1, updated: 0, preserved: 1 });
      expect(currentRow()).toMatchObject({
        ...saved,
        missing_amounts:
          change === "checkout" ? ["inconsistent", "identity_pending"] : ["inconsistent"],
      });
      expect(result.issues.some((issue) => issue.kind === "identity")).toBe(change === "checkout");
      expect(updates).toHaveLength(1);
      expect(Object.keys(updates[0]!).sort()).toEqual(["missing_amounts", "updated_at"]);
    },
  );
  it("não altera a hospedagem quando a leitura das revisões está incompleta", async () => {
    await runSync();
    const before = structuredClone(rows);
    financeBody = receivable(115000);
    truncated = "payout_closing_items";
    await expect(runSync()).rejects.toThrow(/histórico completo/);
    expect(rows).toEqual(before);
  });

  it("interrompe a rotina se a lista de imóveis chegou parcial", async () => {
    truncated = "implementation_projects";
    await expect(
      runUpcomingSync({ supabase: createSupabase() }, { get: mocks.get }, "2026-10-01", 1),
    ).rejects.toThrow(/todos os imóveis/);
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it("sinaliza falha ao registrar um cancelamento protegido", async () => {
    await runSync();
    tasks = [{ payout_reservation_id: currentRow().id, status: "em_andamento" }];
    remoteItems = [{ ...remote, status: "cancelled" }];
    writeError = true;
    expect(await runSync()).toMatchObject({
      failed: 1,
      removed: 0,
      issues: [{ kind: "write" }],
    });
  });

  it("só reativa com titular e recebível válidos, preservando ajuste e exclusão manual", async () => {
    await runSync();
    const saved = currentRow();
    saved.manual_amounts = ["gross"];
    saved.gross_cents = 123456;
    saved.notes += "\n[statement-excluded]";
    tasks = [{ payout_reservation_id: saved.id, status: "concluida" }];
    remoteItems = [{ ...remote, is_block: true }];
    await runSync();
    expect(currentRow().missing_amounts).toEqual([CENTRAL_CANCELLED_OR_BLOCKED]);
    const before = structuredClone(rows);
    remoteItems = [remote];
    for (const body of [receivable(null), { ...receivable(), property_id: projectId }, {}]) {
      financeBody = body;
      expect((await runSync(true)).failed).toBeGreaterThan(0);
      expect(rows).toEqual(before);
    }
    financeBody = receivable(150000);
    finance404 = true;
    await runSync();
    finance404 = false;
    statementOk = false;
    await runSync(true);
    expect(rows).toEqual(before);
    statementOk = true;
    expect((await runSync()).updated).toBe(1);
    expect(currentRow()).toMatchObject({
      id: saved.id,
      gross_cents: 123456,
      manual_amounts: ["gross"],
      missing_amounts: [],
    });
    expect(isStatementExcluded(currentRow())).toBe(true);
  });

  it("reimportação integral não cobra de novo o pagamento direto confirmado", async () => {
    await runSync();
    currentRow().payout_flow = "platform_auto";
    currentRow().owner_direct_cents = 70000;
    const before = structuredClone(currentRow());
    expect(await runSync(true)).toMatchObject({ failed: 1, preserved: 1 });
    expect(currentRow()).toMatchObject({
      payout_flow: "platform_auto",
      owner_direct_cents: before.owner_direct_cents,
      missing_amounts: ["payout_flow_pending"],
    });
    expect(computeStatement("2026-10", 20, rows, [], [])).toMatchObject({
      balance: 0,
      isFinalBalance: false,
    });
  });

  it("não reativa pagamento direto confirmado com modalidade divergente", async () => {
    await runSync();
    currentRow().payout_flow = "platform_auto";
    currentRow().owner_direct_cents = 70000;
    remoteItems = [{ ...remote, status: "cancelled" }];
    await runSync(true);
    expect(currentRow().missing_amounts).toEqual([CENTRAL_CANCELLED_OR_BLOCKED]);
    const before = structuredClone(rows);
    remoteItems = [remote];
    expect((await runSync(true)).failed).toBe(1);
    expect(rows).toEqual(before);
  });

  it.each([{ is_block: true }, { status: "cancelled" }])(
    "retira só cancelamento ou bloqueio confirmado %o",
    async (state) => {
      await runSync();
      remoteItems = [{ ...remote, ...state }];
      const saved = currentRow();
      saved.manual_amounts = ["gross"];
      expect((await runSync(true)).kept).toBe(1);
      expect(currentRow().missing_amounts).toContain(CENTRAL_CANCELLED_OR_BLOCKED);
      currentRow().manual_amounts = [];
      tasks = [{ payout_reservation_id: saved.id, status: "concluida" }];
      expect((await runSync(true)).protected).toBe(1);
      tasks = [{ payout_reservation_id: saved.id, status: "em_andamento" }];
      expect((await runSync(true)).protected).toBe(1);
      tasks = [];
      currentRow().payout_flow = "platform_auto";
      currentRow().owner_direct_cents = 3000;
      expect((await runSync(true)).protected).toBe(1);
      currentRow().owner_direct_cents = 0;
      expect((await runSync()).removed).toBe(1);
      expect(rows).toEqual([]);
    },
  );

  it.each([{ status: "cancelled" }, { checkout_date: "2026-10-11" }])(
    "revalida o mês pago antes de marcar uma rotina protegida %o",
    async (change) => {
      await runSync();
      tasks = [{ payout_reservation_id: currentRow().id, status: "em_andamento" }];
      const before = structuredClone(rows);
      const supabase = createSupabase();
      const from = supabase.from.getMockImplementation()!;
      let reads = 0;
      supabase.from.mockImplementation((table: string) => {
        if (table === "payout_transfers" && ++reads === 2) transfers = [{ competence: "2026-10" }];
        return from(table);
      });
      await expect(
        syncProjectMonth(
          { supabase },
          { get: mocks.get },
          {
            id: projectId,
            core_property_id: propertyId,
          },
          "2026-10",
          [{ ...remote, ...change }],
        ),
      ).rejects.toThrow(/repasse/);
      expect(rows).toEqual(before);
    },
  );

  it("interrompe a gravação se o repasse for registrado durante as consultas externas", async () => {
    await runSync();
    const before = structuredClone(rows);
    const get = mocks.get.getMockImplementation()!;
    mocks.get.mockImplementation(async (path: string) => {
      if (path.endsWith("/statement")) transfers = [{ competence: "2026-10" }];
      return get(path);
    });
    financeBody = receivable(123456);
    await expect(runSync(true)).rejects.toThrow(/repasse/);
    expect(rows).toEqual(before);
  });

  it("não sobrescreve ajuste manual concorrente quando a revisão muda durante a consulta", async () => {
    await runSync();
    currentRow().updated_at = "2026-10-07T17:00:00Z";
    financeBody = receivable(150000);
    const get = mocks.get.getMockImplementation()!;
    mocks.get.mockImplementation(async (path: string) => {
      if (path.endsWith("/statement")) {
        rows[0] = {
          ...currentRow(),
          updated_at: "2026-10-07T17:01:00Z",
          gross_cents: 99887,
          manual_amounts: ["gross"],
        };
      }
      return get(path);
    });
    expect(await runSync(true)).toMatchObject({
      updated: 0,
      failed: 1,
      issues: [{ kind: "write" }],
    });
    expect(currentRow()).toMatchObject({ gross_cents: 99887, manual_amounts: ["gross"] });
  });

  it.each(["payout_reservations", "payout_transfers", "op_tasks"])(
    "rejeita histórico parcial de %s antes das escritas",
    async (table) => {
      await runSync();
      const before = structuredClone(rows);
      truncated = table;
      remoteItems = [{ ...remote, status: "cancelled" }];
      await expect(runSync()).rejects.toThrow(/histórico completo/);
      expect(rows).toEqual(before);
    },
  );

  it.each([{ id: reservationId }, { ...remote, property_id: projectId }])(
    "rejeita cache incompleto ou de outro imóvel antes de escrever",
    async (item) => {
      await runSync();
      const before = structuredClone(rows);
      await expect(
        syncProjectMonth(
          { supabase: createSupabase() },
          { get: mocks.get },
          {
            id: projectId,
            core_property_id: propertyId,
          },
          "2026-10",
          [item],
        ),
      ).rejects.toThrow(/incompleta ou divergente/);
      expect(rows).toEqual(before);
    },
  );

  it("exige acesso a transferências antes de ler ou sincronizar reservas", async () => {
    const context = {
      supabase: {
        rpc: vi.fn(async (_name: string, { roles }: { roles: string[] }) => ({
          data: roles.includes("operations"),
          error: null,
        })),
        from: vi.fn(() => ({ select: () => ({ not: async () => ({ data: [], error: null }) }) })),
      },
    };
    const input = {
      context,
      data: {
        fresh: true,
        implementationId: projectId,
        month: "2026-10",
        year: 2026,
        today: "2026-10-01",
        months: 1,
      },
    };
    for (const fn of [
      syncCentralReservations,
      syncCentralReservationsYear,
      syncUpcomingReservations,
    ]) {
      await expect(fn(input)).rejects.toThrow(/conferir os repasses/);
    }
    expect(context.supabase.from).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it.each(["operations", "finance", "commercial", "", "admin", "super_admin"])(
    "confere a permissão de importação do titular antes de consultar a Central, perfil %s",
    async (role) => {
      const supabase = {
        rpc: vi.fn(async (_name: string, { roles }: { roles: string[] }) => ({
          data: roles.includes(role),
          error: null,
        })),
        from: vi.fn(() => ({ select: () => ({ not: async () => ({ data: [], error: null }) }) })),
      };
      const ownerInput = { context: { supabase }, data: undefined };
      const request = importCentralOwners(ownerInput);
      if (role === "admin" || role === "super_admin") {
        await expect(request).resolves.toMatchObject({ linked: 0 });
      } else {
        await expect(request).rejects.toThrow(/Acesso restrito/);
        expect(supabase.from).not.toHaveBeenCalled();
      }
      expect(mocks.get).not.toHaveBeenCalled();
    },
  );

  it("recusa um vínculo contraditório antes de consultar reservas", async () => {
    mocks.get.mockResolvedValueOnce({
      ok: true,
      data: { data: { ...linkedProperty.data.data, name: "Outra torre" } },
    });
    await expect(runSync()).rejects.toThrow(/vínculo/);
    expect(rows).toHaveLength(0);
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });

  it("não aplica valores de um recebível com property.id divergente", async () => {
    await runSync();
    const original = currentRow().gross_cents;
    financeBody = Object.assign(receivable(88888), { property: { id: projectId } });
    expect((await runSync()).failed).toBeGreaterThan(0);
    expect(currentRow().gross_cents).toBe(original);
    expect(currentRow().missing_amounts).toContain("inconsistent");
  });

  it("importa duas vezes sem duplicar e atualiza a mesma reserva", async () => {
    expect((await runSync()).imported).toBe(1);
    expect((await runSync()).updated).toBe(0);
    expect(rows).toHaveLength(1);
    financeBody = receivable(120000);
    await runSync();
    expect(rows).toHaveLength(1);
    expect(currentRow()).toMatchObject({
      central_reservation_id: reservationId,
      gross_cents: 120000,
    });
    expect(hasCurrentFinanceContract(currentRow())).toBe(true);
  });

  it("preserva ajuste manual e a observação da equipe", async () => {
    await runSync();
    rows[0] = {
      ...currentRow(),
      gross_cents: 111111,
      manual_amounts: ["gross"],
      notes: `Conferido pela equipe\n${currentRow().notes}`,
    };
    financeBody = receivable(160000);
    await runSync();
    expect(currentRow().gross_cents).toBe(111111);
    expect(currentRow().notes).toContain("Conferido pela equipe");
    expect(currentRow().missing_amounts).not.toContain("gross");
  });

  it("campo ausente preserva o último valor e mantém pendência explícita", async () => {
    await runSync();
    financeBody = receivable(null);
    await runSync();
    expect(currentRow().gross_cents).toBe(100000);
    expect(currentRow().missing_amounts).toContain("gross");
  });

  it("falha só do statement preserva CPF e aceita a leitura financeira v1.2 válida", async () => {
    await runSync();
    currentRow().guest_cpf = "52998224725";
    financeBody = receivable(130000);
    statementOk = false;
    await runSync();
    expect(currentRow()).toMatchObject({ gross_cents: 130000, guest_cpf: "52998224725" });
  });

  it("falha das consultas não perde valores, pendências nem a versão anterior", async () => {
    await runSync();
    const before = structuredClone(currentRow());
    statementOk = false;
    financeOk = false;
    const result = await runSync();
    expect(result).toMatchObject({ failed: 1, preserved: 1 });
    expect(currentRow()).toMatchObject({
      gross_cents: before.gross_cents,
      cleaning_cents: before.cleaning_cents,
      platform_fee_cents: before.platform_fee_cents,
      missing_amounts: [...before.missing_amounts, "inconsistent", "identity_pending"],
      notes: before.notes,
    });
  });
  it("erro de gravação é explícito e não anuncia importação", async () => {
    writeError = true;
    expect(await runSync()).toMatchObject({
      imported: 0,
      failed: 1,
      issues: [{ kind: "write", code: "Sem código", reason: expect.any(String) }],
    });
    expect(rows).toHaveLength(0);
  });
  it("lista incompleta interrompe o mês sem gravar nem remover", async () => {
    await runSync();
    const before = structuredClone(rows);
    malformedPage = true;
    await expect(runSync()).rejects.toThrow("Paginação");
    expect(rows).toEqual(before);
  });
  it("preserva competência com pagamento, inclusive cancelamento", async () => {
    await runSync();
    const before = structuredClone(rows);
    transfers = [{ competence: "2026-10" }];
    remoteItems = [];
    await runSync();
    expect(rows).toEqual(before);
    remoteItems = [remote];
    financeBody = receivable(999999);
    expect(await runSync()).toMatchObject({ protected: 1, updated: 0 });
    expect(rows).toEqual(before);
  });
  it("sincronização automática preserva reserva com rotina concluída", async () => {
    await runSync();
    const before = structuredClone(rows);
    tasks = [
      {
        payout_reservation_id: currentRow().id,
        status: "concluida",
        completed_at: "2026-10-11T10:00:00Z",
      },
    ];
    financeBody = receivable(999999);
    await runJob();
    expect(rows).toEqual(before);
    remoteItems = [];
    await runJob();
    expect(rows).toEqual(before);
  });
  it("campo legado ausente preserva valor salvo em vez de zerar", async () => {
    await runSync();
    currentRow().notes = null;
    const before = currentRow().gross_cents;
    financeOk = false;
    mocks.get.mockImplementation(async (path: string) =>
      path.startsWith("/admin/properties/")
        ? linkedProperty
        : path.endsWith("/statement")
          ? { ok: true, data: { data: { finance: { status: "unavailable" } } } }
          : path.includes("/finance/")
            ? { ok: false, kind: "unavailable" }
            : {
                ok: true,
                data: {
                  data: {
                    items: [remote],
                    page: { limit: 100, count: 1, next_cursor: null, has_more: false },
                  },
                },
              },
    );
    await runSync();
    expect(currentRow().gross_cents).toBe(before);
    expect(currentRow().missing_amounts).toContain("gross");
  });

  it.each([
    { origin: "real", cents: 125000, accepted: true },
    { origin: "real", cents: 0, accepted: true },
    { origin: "estimated", cents: 125000, accepted: false },
    { origin: "real", cents: "125000", accepted: false },
    { origin: "real", cents: -1, accepted: false },
    { origin: "real", cents: 1250.5, accepted: false },
  ])(
    "confere a origem e os centavos do canal antes de preencher o bruto ausente (%o)",
    async ({ origin, cents, accepted }) => {
      await runSync();
      financeBody = receivable(null);
      const observed = {
        ...statement,
        finance: { ...statement.finance, channel_observation: { gross: { origin, cents } } },
      };
      statementBody = observed;
      await runSync();
      expect(currentRow().gross_cents).toBe(accepted ? cents : 100000);
      expect(currentRow().missing_amounts.includes("gross")).toBe(!accepted);
    },
  );

  it.each(["reservation", "property", "same"] as const)(
    "taxa zero exige observação real da mesma reserva e imóvel (%s)",
    async (different) => {
      await runSync();
      const body = receivable();
      financeBody = {
        ...body,
        financial_completeness: "incomplete",
        missing_fields: ["channel_commission"],
        field_status: { ...body.field_status, channel_commission: "unknown" },
        values: { ...body.values, channel_commission: null },
      };
      const observed = {
        ...statement,
        reservation: { id: different === "reservation" ? projectId : reservationId },
        property: { id: different === "property" ? projectId : propertyId },
        finance: {
          ...statement.finance,
          channel_observation: { platform_fee: { origin: "real", cents: 0 } },
        },
      };
      statementBody = observed;
      await runSync(true);
      expect(currentRow().platform_fee_cents).toBe(different === "same" ? 0 : 10000);
      expect(currentRow().missing_amounts.includes("platform_fee")).toBe(different !== "same");
    },
  );

  it("preserva zero manual e mantém a identidade pendente, inclusive ao reimportar", async () => {
    await runSync();
    const saved = currentRow();
    saved.platform_fee_cents = 0;
    saved.manual_amounts = ["platform_fee"];
    saved.missing_amounts = ["identity_pending"];
    delete statementBody.titular_guest.identity;
    const body = receivable();
    financeBody = {
      ...body,
      financial_completeness: "incomplete",
      missing_fields: ["channel_commission"],
      field_status: { ...body.field_status, channel_commission: "unknown" },
      values: { ...body.values, channel_commission: null },
    };
    await runSync(true);
    expect(currentRow()).toMatchObject({
      id: saved.id,
      manual_amounts: ["platform_fee"],
      platform_fee_cents: 0,
      missing_amounts: ["identity_pending"],
    });
  });

  it("adota o pagamento direto informado pelo STAYO APP sem pendência de modalidade", async () => {
    remoteItems = [{ ...remote, channel: "airbnb" }];
    financeBody = {
      ...receivable(),
      channel: "airbnb",
      payout_mode: "direct_from_channel",
      direct_payout: {
        payout_status: "confirmed",
        stayo_liability_recognized: false,
        owner_received_direct: { cents: 72000 },
      },
    };
    await runSync();
    currentRow().payout_flow = "stayo";
    currentRow().missing_amounts = ["payout_flow_pending"];
    const result = await runSync();
    expect(currentRow().payout_flow).toBe("platform_auto");
    expect(currentRow().missing_amounts).not.toContain("payout_flow_pending");
    expect(result.issues.filter((i) => i.kind === "flow")).toHaveLength(0);
  });

  it.each([false, true])(
    "resposta parcial preserva o conjunto salvo, inclusive fresh=%s",
    async (fresh) => {
      await runSync();
      const before = {
        guest_name: currentRow().guest_name,
        guest_cpf: currentRow().guest_cpf,
        guest_document: currentRow().guest_document,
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
      expect(currentRow()).toMatchObject({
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
      guest_name: currentRow().guest_name,
      guest_cpf: currentRow().guest_cpf,
      guest_document: currentRow().guest_document,
    };
    delete statementBody.titular_guest.identity;
    statementBody.titular_guest.name = "Nome Legado Sintético";
    await runSync(true);
    expect(currentRow()).toMatchObject(before);
    expect(currentRow().missing_amounts).toContain("identity_pending");
  });

  it("pendência sobrevive à falha financeira, sem perder pendências anteriores", async () => {
    await runSync();
    currentRow().missing_amounts = ["gross", "payout_pending"];
    financeOk = false;
    statementBody.titular_guest.document_visibility = "restricted";
    await runSync(true);
    expect(currentRow().missing_amounts).toEqual(["gross", "payout_pending", "identity_pending"]);
    expect(currentRow().guest_cpf).toBe("52998224725");
  });

  it("mudança de CPF para passaporte exige revisão mesmo com os mesmos dígitos", async () => {
    await runSync();
    currentRow().missing_amounts = ["gross", "identity_pending"];
    financeOk = false;
    statementBody.titular_guest = {
      ...statement.titular_guest,
      document_type: "passaporte",
      name: "Estrangeiro Sintético",
      cpf: null,
      document: "52998224725",
      document_status: "non_cpf_document",
    };
    await runSync();
    expect(currentRow()).toMatchObject({
      guest_name: "Titular Simulado",
      guest_cpf: "52998224725",
      guest_document: null,
      missing_amounts: ["gross", "identity_pending"],
    });
    statementBody = structuredClone(statement);
    await runSync();
    expect(currentRow()).toMatchObject({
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
    expect(currentRow()).toMatchObject({
      guest_name: "Titular Simulado",
      guest_cpf: "52998224725",
      gross_cents: 170000,
      missing_amounts: ["identity_pending"],
    });
  });

  it.each(["em_andamento", "concluida", "direto"])(
    "mudança de datas ou canal com histórico %s mantém a conferência pendente sem alterar valores",
    async (protection) => {
      await runSync();
      if (protection === "direto") {
        currentRow().payout_flow = "platform_auto";
        currentRow().owner_direct_cents = 70000;
      } else tasks = [{ payout_reservation_id: currentRow().id, status: protection }];
      currentRow().missing_amounts = ["gross"];
      const saved = structuredClone(currentRow());
      remoteItems = [
        protection === "concluida"
          ? { ...remote, channel: "booking" }
          : { ...remote, checkout_date: "2026-10-11" },
      ];
      statementBody.titular_guest.name = "Outra Pessoa";
      mocks.get.mockClear();
      const result = await runSync();
      expect(result.issues).toContainEqual(expect.objectContaining({ kind: "identity" }));
      expect(currentRow()).toMatchObject({
        ...saved,
        missing_amounts: ["gross", "identity_pending"],
      });
      expect(computeStatement("2026-10", 20, rows, [], []).isFinalBalance).toBe(false);
      if (protection !== "direto")
        expect(mocks.get.mock.calls.some(([path]) => String(path).endsWith("/statement"))).toBe(
          false,
        );
      await runSync();
      expect(updates).toHaveLength(1);
      remoteItems = [remote];
      statementBody = structuredClone(statement);
      await runSync();
      expect(currentRow().missing_amounts).not.toContain("identity_pending");
    },
  );

  it("nova reserva parcial guarda nome de origem sem documento e sinaliza pendência", async () => {
    statementBody.titular_guest = { ...statement.titular_guest, name: "", cpf: "529.982.247-25" };
    await runSync();
    expect(currentRow()).toMatchObject({
      guest_name: remote.guest_name,
      guest_cpf: null,
      guest_document: null,
      missing_amounts: ["identity_pending"],
    });
  });

  it("registro protegido atualiza identidade inteira sem consultar nem alterar valores", async () => {
    await runSync();
    currentRow().guest_cpf = null;
    tasks = [
      {
        payout_reservation_id: currentRow().id,
        status: "concluida",
        completed_at: "2026-10-11T10:00:00Z",
      },
    ];
    currentRow().missing_amounts = ["gross", "identity_pending"];
    statementBody.titular_guest = {
      ...statement.titular_guest,
      name: "Principal Sintético",
      cpf: null,
      document_status: "non_cpf_document",
      document: "TEST-FOREIGN-02",
    };
    mocks.get.mockClear();
    await runJob();
    expect(currentRow()).toMatchObject({
      guest_name: "Principal Sintético",
      guest_cpf: null,
      guest_document: "TEST-FOREIGN-02",
      gross_cents: 100000,
      missing_amounts: ["gross"],
    });
    expect(
      mocks.get.mock.calls.some(([path]) => String(path).includes("/finance/receivables/")),
    ).toBe(false);
  });

  it.each([false, true])(
    "impede trocar o documento salvo sem revisão mesmo em ficha completa (fresh=%s)",
    async (fresh) => {
      await runSync();
      const saved = structuredClone(currentRow());
      statementBody.titular_guest = {
        ...statement.titular_guest,
        name: "Outra Pessoa",
        cpf: "12345678909",
        document: "12345678909",
      };
      const result = await runSync(fresh);
      expect(currentRow()).toMatchObject({
        guest_name: saved.guest_name,
        guest_cpf: saved.guest_cpf,
        guest_document: null,
        missing_amounts: ["identity_pending"],
      });
      expect(result.issues).toContainEqual(
        expect.objectContaining({ kind: "identity", reason: expect.stringContaining("ADM") }),
      );
      expect(JSON.stringify(result.issues)).not.toMatch(/12345678909|Outra Pessoa|529/);
      expect(computeStatement("2026-10", 20, rows, [], []).isFinalBalance).toBe(false);
    },
  );

  it("usa o principal aprovado no lugar do nome do canal e repetir não regrava", async () => {
    statementBody.titular_guest.document_status = "missing";
    await runSync();
    expect(currentRow().missing_amounts).toContain("identity_pending");
    remoteItems = [{ ...remote, web_checkin_status: "approved" }];
    statementBody.titular_guest = {
      ...statement.titular_guest,
      name: "Principal Aprovado",
      identity: {
        version: 1,
        source: "primary_guest",
        source_id: "44444444-4444-4444-8444-444444444444",
        approved_checkin: true,
      },
    };
    expect(await runSync()).toMatchObject({ updated: 1, failed: 0 });
    expect(currentRow()).toMatchObject({
      guest_name: "Principal Aprovado",
      guest_cpf: "52998224725",
      guest_document: null,
      missing_amounts: [],
    });
    expect(await runSync()).toMatchObject({ updated: 0, failed: 0 });
    expect(updates).toHaveLength(1);
    remoteItems = [{ ...remote, web_checkin_status: "in_review" }];
    await runSync(true);
    expect(currentRow()).toMatchObject({
      guest_name: "Principal Aprovado",
      guest_cpf: "52998224725",
      missing_amounts: ["identity_pending"],
    });
  });
  it.each(["direto", "modalidade", "extra"])(
    "reconcilia titular mesmo com divergência de %s, sem tocar nos valores",
    async (causa) => {
      remoteItems = [{ ...remote, channel: "airbnb" }];
      financeBody = { ...receivable(), channel: "airbnb" };
      await runSync();
      const id = currentRow().id;
      if (causa === "extra") {
        adjustmentHistory = [
          { reservation_id: id, item_id: "item", kind: "extra", revision: 1, voided: false },
        ];
        financeBody = { ...receivable(120000), channel: "airbnb" };
      } else {
        currentRow().payout_flow = "platform_auto";
        if (causa === "direto") currentRow().owner_direct_cents = 70000;
        else financeBody = { ...receivable(), channel: "airbnb", payout_mode: "unknown" };
      }
      const saved = structuredClone(currentRow());
      statementBody.titular_guest.status = "ambiguous";
      const failed = await runSync(true);
      expect(failed.failed).toBeGreaterThan(0);
      expect(currentRow().missing_amounts).toContain("identity_pending");
      expect(currentRow().guest_cpf).toBe(saved.guest_cpf);
      statementBody.titular_guest = { ...statement.titular_guest, name: "Nome Conferido" };
      await runSync(true);
      expect(currentRow()).toMatchObject({
        guest_name: "Nome Conferido",
        guest_cpf: saved.guest_cpf,
        gross_cents: saved.gross_cents,
        payout_flow: saved.payout_flow,
      });
      expect(currentRow().owner_direct_cents).toBe(saved.owner_direct_cents);
      expect(currentRow().missing_amounts).not.toContain("identity_pending");
      if (causa !== "modalidade")
        expect(currentRow().missing_amounts).toContain(
          causa === "extra" ? "inconsistent" : "payout_flow_pending",
        );
    },
  );

  it("registro protegido parcial mantém identidade e explicita erro de gravação", async () => {
    await runSync();
    tasks = [
      {
        payout_reservation_id: currentRow().id,
        status: "concluida",
        completed_at: "2026-10-11T10:00:00Z",
      },
    ];
    statementBody.titular_guest.name = "";
    await runSync();
    expect(currentRow()).toMatchObject({
      guest_name: "Titular Simulado",
      guest_cpf: "52998224725",
      missing_amounts: ["identity_pending"],
    });
    statementBody = structuredClone(statement);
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
      currentRow().checkin_date = `${paidMonth}-07`;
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

  it.each([
    { id: propertyId },
    { reservation_id: propertyId },
    { property_id: projectId },
    { property: null },
    { currency: "USD" },
    { currency: undefined },
    { channel: "airbnb" },
    { reservation_status: "cancelled" },
    { financial_status: "cancelled" },
    { stay: { checkin_date: "2026-10-08", checkout_date: remote.checkout_date } },
    { stay: { checkin_date: remote.checkin_date, checkout_date: "2026-10-11" } },
    { values: { ...receivable().values, gross: { cents: 540000, currency: "USD" } } },
    { values: { ...receivable().values, gross: { cents: 540000.5 } } },
  ])(
    "rejeita recebível de contrato divergente sem perder pendências e centavos (%o)",
    async (change) => {
      await runSync();
      currentRow().missing_amounts = ["cleaning"];
      financeBody = { ...receivable(540000), ...change };
      const result = await runSync(true);
      expect(result.failed).toBeGreaterThan(0);
      expect(currentRow()).toMatchObject({
        gross_cents: 100000,
        missing_amounts: ["cleaning", "inconsistent"],
      });
    },
  );
  it("só importa manualmente o mês de uma ficha em implantação não inscrita, inclusive dia 31", async () => {
    projectStatus = "em_implantacao";
    operationalStatus = "implantacao";
    remoteItems = [{ ...remote, checkin_date: "2026-10-31", checkout_date: "2026-11-03" }];
    financeBody = {
      ...receivable(),
      stay: { checkin_date: "2026-10-31", checkout_date: "2026-11-03" },
    };
    expect(await runJob()).toMatchObject({ properties: 0, imported: 0 });
    expect(mocks.get).not.toHaveBeenCalled();
    expect(await runSync()).toMatchObject({ found: 1, imported: 1, failed: 0 });
    expect(currentRow().checkin_date).toBe("2026-10-31");
    expect(projectStatus).toBe("em_implantacao");
  });

  function batch(
    size: number,
    mode: "normal" | "cross" | "missing" | "repeat" | "legacy" = "normal",
  ) {
    const stays = Array.from({ length: size }, (_, i) => ({
      ...remote,
      id: "a1111111-1111-4111-8111-" + String(i + 1).padStart(12, "0"),
      reservation_code: "RSV-" + String(i + 1).padStart(5, "0"),
    }));
    remoteItems = stays;
    const fallback = mocks.get.getMockImplementation()!;
    mocks.get.mockImplementation(
      async (path: string, schema: unknown, query?: Record<string, string>) => {
        if (path === "/finance/receivables")
          return {
            ok: true,
            data: {
              data: {
                items: stays.map((r, index) => ({
                  ...receivable(100000 + index),
                  id: r.id,
                  reservation_id: r.id,
                })),
                page: { limit: 100, count: size, next_cursor: null, has_more: false },
              },
            },
          };
        if (path === "/admin/reservations" && query?.["statement_ids"] && mode !== "legacy") {
          const items = query["statement_ids"]
            .split(",")
            .reverse()
            .map((id) => ({
              reservation: {
                id,
                checkin_date: remote.checkin_date,
                checkout_date: remote.checkout_date,
                reservation_status: remote.status,
              },
              property: { id: mode === "cross" ? projectId : propertyId },
              titular_guest: {
                ...statement.titular_guest,
                identity: { ...statement.titular_guest.identity, source_id: id },
              },
            }));
          if (mode === "missing") items.pop();
          if (mode === "repeat") items[0] = items[1]!;
          return { ok: true, data: { data: { kind: "statement_holders_v1", items } } };
        }
        if (path.endsWith("/statement")) {
          const id = path.split("/")[3]!;
          return {
            ok: true,
            data: {
              data: {
                ...statement,
                reservation: { id },
                titular_guest: {
                  ...statement.titular_guest,
                  identity: { ...statement.titular_guest.identity, source_id: id },
                },
              },
            },
          };
        }
        return fallback(path, schema, query);
      },
    );
  }
  it("consulta seis estadias em quatro chamadas ao Guia, sem recarregar o histórico nem duplicar na repetição", async () => {
    batch(6);
    expect(await runSync()).toMatchObject({ found: 6, imported: 6, failed: 0 });
    expect(mocks.get).toHaveBeenCalledTimes(4);
    expect(mocks.get).toHaveBeenCalledWith(
      "/admin/reservations",
      expect.anything(),
      expect.objectContaining({
        property_id: propertyId,
        checkin_from: "2026-10-01",
        checkin_to: "2026-10-31",
      }),
    );
    expect(mocks.get).toHaveBeenCalledWith(
      "/finance/receivables",
      expect.anything(),
      expect.objectContaining({
        property_id: propertyId,
        from: "2026-10-01",
        to: "2026-10-31",
        date_basis: "checkin",
      }),
    );
    expect(rows.map((x) => x.gross_cents)).toEqual([
      100000, 100001, 100002, 100003, 100004, 100005,
    ]);
    expect(rows.every((x) => !x.missing_amounts.length)).toBe(true);
    expect(await runSync()).toMatchObject({ found: 6, imported: 0, updated: 0, failed: 0 });
    expect(rows).toHaveLength(6);
  });
  it("mantém o mesmo limite de consultas por lote e pagina os titulares sem misturar documentos", async () => {
    batch(33);
    expect(await runSync()).toMatchObject({ imported: 33, failed: 0 });
    expect(mocks.get).toHaveBeenCalledTimes(5);
    expect(rows).toHaveLength(33);
  });
  it("retoma demonstrativos individuais ao receber a página anterior à projeção", async () => {
    batch(2, "legacy");
    expect(await runSync()).toMatchObject({ imported: 2, failed: 0 });
    expect(mocks.get.mock.calls.filter(([p]) => String(p).endsWith("/statement"))).toHaveLength(2);
  });
  it.each(["cross", "missing", "repeat"] as const)(
    "interrompe lote %s antes da escrita",
    async (mode) => {
      batch(3, mode);
      await expect(runSync()).rejects.toThrow(/titulares/);
      expect(rows).toHaveLength(0);
    },
  );
  it("uma janela de três meses faz uma única consulta financeira e não pula o cancelamento local", async () => {
    batch(3);
    const ctx = { supabase: createSupabase() };
    const task = () => runUpcomingSync(ctx, { get: mocks.get }, "2026-10-14", 3);
    expect(await task()).toMatchObject({ found: 3, imported: 3, failed: 0 });
    expect(mocks.get.mock.calls.filter(([p]) => p === "/finance/receivables")).toHaveLength(1);
    expect(mocks.get).toHaveBeenCalledWith(
      "/finance/receivables",
      expect.anything(),
      expect.objectContaining({ from: "2026-10-01", to: "2026-12-31" }),
    );
    remoteItems = remoteItems.map((x) => ({ ...x, status: "cancelled" }));
    expect(await task()).toMatchObject({ found: 0, removed: 3, failed: 0 });
    expect(rows).toHaveLength(0);
  });
  it("remove apenas a classificação do campo confirmado em reimportação", async () => {
    await runSync();
    currentRow().cleaning_cents = 0;
    currentRow().manual_amounts = ["cleaning"];
    const original = receivable();
    financeBody = {
      ...original,
      values: { ...original.values, cleaning: { cents: 0 }, channel_commission: { cents: 0 } },
      field_status: {
        gross: "known",
        cleaning: "needs_classification",
        channel_commission: "needs_classification",
      },
      financial_completeness: "needs_classification",
      missing_fields: ["cleaning", "channel_commission"],
    };
    await runSync();
    expect(currentRow()).toMatchObject({
      cleaning_cents: 0,
      manual_amounts: ["cleaning"],
      missing_amounts: ["classify:platform_fee"],
    });
  });
  it("a limpeza isolada do canal nunca substitui o valor de limpeza com enxoval", async () => {
    const original = receivable();
    const partial = {
      ...original,
      values: { ...original.values, cleaning: { cents: null } },
      field_status: { ...original.field_status, cleaning: "unknown" },
      financial_completeness: "incomplete",
      missing_fields: ["cleaning"],
    };
    const cleaning = { origin: "real", cents: 20000 };
    financeBody = { ...partial, channel_observation: { cleaning } };
    await runSync();
    expect(currentRow().missing_amounts).toContain("cleaning");
    financeBody = {
      ...partial,
      channel_observation: { cleaning, cleaning_and_linen: { origin: "real", cents: 30000 } },
    };
    await runSync();
    expect(currentRow()).toMatchObject({ cleaning_cents: 30000, missing_amounts: [] });
  });
  it("inscrição do financeiro exige o mesmo UUID e reaproveita o recebível da competência", async () => {
    projectStatus = "prospect";
    operationalStatus = "nao_classificado";
    enrolled = [{ implementation_id: projectId, core_property_id: reservationId }];
    expect(await runJob()).toMatchObject({ properties: 0, imported: 0 });
    enrolled = [{ implementation_id: projectId, core_property_id: propertyId }];
    expect(await runJob()).toMatchObject({ properties: 1, imported: 1, failed: 0 });
    expect(mocks.get).toHaveBeenCalledWith(
      "/admin/reservations",
      expect.anything(),
      expect.objectContaining({ checkin_from: "2026-10-01", checkin_to: "2026-10-31" }),
    );
    expect(mocks.get).toHaveBeenCalledWith(
      "/finance/receivables",
      expect.anything(),
      expect.objectContaining({
        date_basis: "checkin",
        from: "2026-10-01",
        to: "2026-10-31",
        projection: "minimal",
      }),
    );
    expect(
      mocks.get.mock.calls.some(([path]) => String(path).includes("/finance/receivables/")),
    ).toBe(false);
    expect(mocks.get.mock.calls.some(([path]) => String(path).endsWith("/statement"))).toBe(true);
    expect(projectStatus).toBe("prospect");
  });
  it("reconfere o imóvel mesmo após a inscrição explícita", async () => {
    projectStatus = "prospect";
    operationalStatus = "implantacao";
    enrolled = [{ implementation_id: projectId, core_property_id: propertyId }];
    const get = mocks.get.getMockImplementation()!;
    mocks.get.mockImplementation(async (...args: unknown[]) =>
      args[0] === "/admin/properties"
        ? {
            ok: true,
            data: {
              data: {
                items: [{ ...linkedProperty.data.data, name: "Outra unidade" }],
                page: { count: 1, limit: 100, next_cursor: null, has_more: false },
              },
            },
          }
        : get(...args),
    );
    expect(await runJob()).toMatchObject({ failedProperties: 1, imported: 0 });
    expect(rows).toHaveLength(0);
  });
  it("repete a competência anterior até dia 10 só para uma pendência local sem criar nem excluir", async () => {
    await runJob("2026-11-10");
    expect(rows).toEqual([]);
    await runSync();
    currentRow().missing_amounts = ["gross"];
    financeBody = receivable(130000);
    remoteItems = [{ ...remote, status: "cancelled" }];
    await runJob("2026-11-10");
    expect(rows).toHaveLength(1);
    remoteItems = [remote];
    expect(await runJob("2026-11-10")).toMatchObject({ updated: 1 });
    expect(currentRow()).toMatchObject({ gross_cents: 130000, missing_amounts: [] });
    financeBody = receivable(140000);
    expect(await runJob("2026-11-10")).toMatchObject({ updated: 0 });
    expect(currentRow().gross_cents).toBe(130000);
    mocks.get.mockClear();
    remoteItems = [];
    await runJob("2026-11-11");
    expect(mocks.get).toHaveBeenCalledWith(
      "/admin/reservations",
      expect.anything(),
      expect.objectContaining({ checkin_from: "2026-11-01" }),
    );
  });
  it("uma reserva em outra ficha não gera nova importação nem consulta sensível", async () => {
    await runSync();
    currentRow().implementation_id = "outra-ficha";
    const before = structuredClone(rows);
    mocks.get.mockClear();
    expect(await runSync()).toMatchObject({
      failed: 1,
      preserved: 1,
      imported: 0,
      issues: [{ kind: "write" }],
    });
    expect(rows).toEqual(before);
    expect(mocks.get.mock.calls.some(([path]) => String(path).endsWith("/statement"))).toBe(false);
  });
  it("histórico de recebimentos impede retirada, mesmo após revisão", async () => {
    await runSync();
    receiptHistory = [{ reservation_id: currentRow().id }];
    remoteItems = [{ ...remote, status: "cancelled" }];
    expect(await runSync(true)).toMatchObject({ kept: 1, removed: 0, failed: 0 });
    expect(currentRow().missing_amounts).toContain(CENTRAL_CANCELLED_OR_BLOCKED);
  });
  it("na base anterior à 0117 sinaliza cancelamento do Guia sem apagar a reserva", async () => {
    await runSync();
    const original = currentRow().id;
    remoteItems = [{ ...remote, status: "cancelled" }];
    schemaIssue = { table: "payout_receipt_revisions", code: "42P01" };
    expect(await runSync(true)).toMatchObject({ protected: 1, removed: 0, failed: 0 });
    expect(currentRow()).toMatchObject({
      id: original,
      missing_amounts: [CENTRAL_CANCELLED_OR_BLOCKED],
    });
  });
  it("preserva a operação padrão sem adesões ou retentativa anterior à 0118", async () => {
    schemaIssue = { table: "payout_sync_enrollments", code: "42P01" };
    expect(await runJob("2026-10-01")).toMatchObject({ properties: 1, imported: 1 });
    expect(mocks.get).toHaveBeenCalledWith(
      "/admin/reservations",
      expect.anything(),
      expect.objectContaining({ checkin_from: "2026-10-01" }),
    );
    projectStatus = "prospect";
    operationalStatus = "implantacao";
    enrolled = [{ implementation_id: projectId, core_property_id: propertyId }];
    expect(await runJob()).toMatchObject({ properties: 0 });
  });
  it("erro de acesso ao histórico ou adesões continua bloqueando a operação", async () => {
    await runSync();
    const before = structuredClone(rows);
    remoteItems = [{ ...remote, status: "cancelled" }];
    schemaIssue = { table: "payout_receipt_revisions", code: "42501" };
    await expect(runSync()).rejects.toThrow(/histórico completo/);
    schemaIssue = { table: "payout_sync_enrollments", code: "42501" };
    await expect(runJob()).rejects.toThrow(/autorizações/);
    expect(rows).toEqual(before);
  });
  it("atualizar manualmente depois da limpeza só muda campos financeiros e preserva ajuste", async () => {
    await runSync();
    const id = currentRow().id;
    tasks = [{ payout_reservation_id: id, status: "concluida" }];
    currentRow().manual_amounts = ["cleaning"];
    currentRow().cleaning_cents = 21000;
    financeBody = receivable(130000);
    expect(await runSync()).toMatchObject({ updated: 1, failed: 0 });
    expect(currentRow()).toMatchObject({ id, gross_cents: 130000, cleaning_cents: 21000 });
    expect(updates[0]).not.toHaveProperty("implementation_id");
    expect(updates[0]).not.toHaveProperty("checkout_date");
    expect(tasks).toEqual([{ payout_reservation_id: id, status: "concluida" }]);
    remoteItems = [{ ...remote, checkout_date: "2026-10-17" }];
    expect(await runSync(true)).toMatchObject({ failed: 1, updated: 0, protected: 1 });
  });
  it("modalidade desconhecida pede conferência, sem criar marcador que impeça o registro no fechamento", async () => {
    remoteItems = [{ ...remote, channel: "Airbnb" }];
    financeBody = { ...receivable(), channel: "AirBNB", payout_mode: "unknown" };
    expect(await runSync()).toMatchObject({ failed: 0, imported: 1, issues: [{ kind: "flow" }] });
    expect(currentRow().missing_amounts).toEqual([]);
    currentRow().payout_flow = "platform_auto";
    currentRow().missing_amounts = ["owner_direct", "payout_pending"];
    const before = structuredClone(rows);
    expect(await runSync(true)).toMatchObject({ failed: 1, preserved: 1 });
    expect(rows).toEqual(before);
  });

  it.each(["pausado", "cancelado", "nao_convertido"])(
    "suspende a ficha %s mesmo com adesão e classificação operacional antigas",
    async (status) => {
      projectStatus = status;
      enrolled = [{ implementation_id: projectId, core_property_id: propertyId }];
      expect(await runJob()).toMatchObject({ properties: 0, imported: 0 });
      await expect(runSync()).rejects.toThrow(/Ficha pausada/);
      expect(mocks.get).not.toHaveBeenCalled();
    },
  );
});
