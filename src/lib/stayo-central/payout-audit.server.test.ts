import { afterEach, describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { createCentralHttp } from "./http.server";
import { listAll } from "./sync.server";
import { readMonthlyAudit } from "./payout-audit.server";

describe("leitura financeira por competência", () => {
  it("restringe a lista ao endpoint correto, sem reaproveitar filtros de reservas", async () => {
    const urls: URL[] = [];
    const http = createCentralHttp({
      token: "teste",
      fetcher: async (input) => {
        const url = new URL(String(input));
        urls.push(url);
        const first = !url.searchParams.has("cursor");
        return Response.json({
          data: {
            items: [
              {
                id: first
                  ? "11111111-1111-4111-8111-111111111111"
                  : "22222222-2222-4222-8222-222222222222",
              },
            ],
            page: { limit: 100, count: 1, has_more: first, next_cursor: first ? "next" : null },
          },
        });
      },
    });
    const result = await listAll(http, "receivables", {
      from: "2026-12-01",
      to: "2026-12-31",
      date_basis: "checkin",
      projection: "minimal",
    });
    expect(result).toHaveLength(2);
    expect((await http.get("/finance/receivables/extra", z.unknown())).ok).toBe(false);
    expect(urls).toHaveLength(2);
    expect(urls[1]?.pathname).toBe("/api/v1/finance/receivables");
    expect(Object.fromEntries(urls[1]!.searchParams)).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
      date_basis: "checkin",
      projection: "minimal",
      limit: "100",
      cursor: "next",
    });
  });
  it("sem papel financeiro não lê o mês", async () => {
    const supabase = { rpc: vi.fn(async () => ({ data: false, error: null })), from: vi.fn() };
    await expect(
      readMonthlyAudit(supabase as unknown as Parameters<typeof readMonthlyAudit>[0], "2026-12"),
    ).rejects.toThrow(/permissão/);
    expect(supabase.from).not.toHaveBeenCalled();
    expect(supabase.rpc).toHaveBeenCalledWith("has_admin_role", {
      roles: ["super_admin", "admin", "finance"],
    });
  });
});

import { canRecordReceipt } from "./payout-audit.server";
import { readTracking, trackJob } from "./payout-tracking.server";
describe("decisões do financeiro", () => {
  it("só permite a versão conferida da mesma reserva e ficha", () => {
    const req = {
      month: "2026-12",
      implementationId: "a",
      id: "x",
      updated_at: "v1",
      revision: 2,
      amount: 500,
      confirmation: 500,
      reason: "Extrato mensal",
      limit: 900,
    };
    const row = {
      implementationId: "a",
      state: "review",
      receipts: [{ id: "x", updated_at: "v1", revision: 2, limit: 900, allowCredit: true }],
    } as NonNullable<Parameters<typeof canRecordReceipt>[0]>;
    expect(canRecordReceipt(row, req)).toBe(true);
    for (const change of [
      { id: "y" },
      { implementationId: "b" },
      { revision: 1 },
      { updated_at: "v2" },
      { limit: 1000 },
      { amount: 901, confirmation: 901 },
      { confirmation: 501 },
      { amount: -1, confirmation: -1 },
    ]) {
      expect(canRecordReceipt(row, { ...req, ...change })).toBe(false);
    }
    expect(canRecordReceipt({ ...row, state: "paid" }, req)).toBe(false);
    expect(canRecordReceipt(undefined, req)).toBe(false);
  });
  it.each(["success", "partial", "failed"])(
    "registra resultado %s sem salvar dados da API",
    async (status) => {
      const update = vi.fn(() => ({ eq: async () => ({ error: null }) }));
      const db = {
        from: () => ({
          insert: () => ({
            select: () => ({ single: async () => ({ data: { id: "job" }, error: null }) }),
          }),
          update,
        }),
      } as unknown as Parameters<typeof trackJob>[0];
      const task = trackJob(db, async () => {
        if (status === "failed") throw Error("conteúdo privado");
        return {
          properties: 2,
          failedProperties: status === "partial" ? 1 : 0,
          imported: 1,
          updated: 0,
          failed: 0,
          issues: ["conteúdo privado"],
        };
      });
      if (status === "failed") await expect(task).rejects.toThrow("Falha na sincronização");
      else expect(JSON.stringify(await task)).not.toContain("privado");
      expect(update).toHaveBeenCalledWith(expect.objectContaining({ status }));
      expect(JSON.stringify(update.mock.calls)).not.toContain("privado");
    },
  );
});

describe("compatibilidade com a carteira anterior ao histórico de recebimentos", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const missingTable = (table: string) => ({
    code: "PGRST205",
    message: `Could not find the table 'public.${table}' in the schema cache`,
  });
  const missingColumn = {
    code: "42703",
    message: "column payout_statement_rows.closing_received_cents does not exist",
  };
  const simulate = (errors: Record<string, unknown>) => {
    const id = "11111111-1111-4111-8111-111111111111";
    const property = { id, name: "Unidade de teste", status: "active" };
    const row = {
      id,
      implementation_id: id,
      central_reservation_id: null,
      reservation_code: "TEST-01",
      checkin_date: "2026-12-10",
      checkout_date: "2026-12-12",
      channel: "direta",
      gross_cents: 125000,
      platform_fee_cents: 0,
      cleaning_cents: 25000,
      owner_direct_cents: 0,
      payout_flow: "stayo",
      manual_amounts: [],
      missing_amounts: [],
      updated_at: "2026-12-12T00:00:00Z",
      guest_name: "Titular fictício",
      notes: null,
      closing_revision: null,
      closing_kind: null,
      closing_source: null,
    };
    const data: Record<string, unknown[]> = {
      implementation_projects: [
        { id, nickname: property.name, core_property_id: id, owner_id: id, status: "ativo" },
      ],
      implementation_contract_conditions: [
        { id, implementation_id: id, administration_fee: 20, payout_mode: "day10_report" },
      ],
      owner_payout_accounts: [{ id }],
      payout_reservations: [row],
      payout_statement_rows: [
        {
          ...row,
          closing_received_cents: null,
          closing_receipt_revision: 0,
          closing_receipt_stale: false,
        },
      ],
      original: [row],
    };
    vi.stubEnv("STAYO_API_TOKEN", "teste");
    vi.stubGlobal("fetch", async (input: string) => {
      const items = input.includes("/admin/properties") ? [property] : [];
      return Response.json({
        data: {
          items,
          page: { count: items.length, limit: 100, has_more: false, next_cursor: null },
        },
      });
    });
    return {
      rpc: vi.fn(async () => ({ data: true, error: null })),
      from(table: string) {
        return {
          select(fields: string) {
            const key =
              table === "payout_statement_rows" && !fields.includes("closing_received_cents")
                ? "original"
                : table;
            const result = async () => {
              const rows = data[key] ?? [];
              return errors[key]
                ? { data: null, error: errors[key], count: null }
                : { data: rows, error: null, count: rows.length };
            };
            const q = {
              not: () => q,
              neq: () => q,
              gte: () => q,
              lte: () => q,
              eq: () => q,
              order: () => q,
              range: result,
              limit: result,
            };
            return q;
          },
        };
      },
    } as unknown as Parameters<typeof readMonthlyAudit>[0];
  };
  it("mantém a leitura e as permissões atuais quando as colunas existem", async () => {
    const rows = await readMonthlyAudit(simulate({}), "2026-12");
    expect(rows).toMatchObject([
      { legacyReceipts: false, balance: 80000, state: "ready", reportReady: true },
    ]);
  });
  it("calcula uma estimativa na 0115, sem permitir Pix, confirmação ou relatório definitivo", async () => {
    const db = simulate({
      payout_statement_rows: missingColumn,
      payout_flow_confirmations: missingTable("payout_flow_confirmations"),
      payout_sync_enrollments: missingTable("payout_sync_enrollments"),
      payout_sync_runs: missingTable("payout_sync_runs"),
    });
    const rows = await readMonthlyAudit(db, "2026-12");
    expect(rows).toMatchObject([
      {
        legacyReceipts: true,
        balance: 80000,
        state: "review",
        reportReady: false,
        toConfirm: [],
        receipts: [],
      },
    ]);
    expect(await readTracking(db)).toMatchObject({
      legacyTracking: true,
      enrolled: [],
      latest: null,
    });
    expect(JSON.stringify(rows)).not.toContain("Titular fictício");
  });
  it.each([
    { payout_statement_rows: { ...missingColumn, code: "42501" } },
    {
      payout_statement_rows: {
        ...missingColumn,
        message: "column payout_statement_rows.gross_cents does not exist",
      },
    },
    { payout_statement_rows: missingColumn, original: { code: "42501" } },
    { payout_flow_confirmations: missingTable("payout_reservations") },
    { payout_flow_confirmations: { code: "503", message: "offline" } },
  ])("não disfarça falha de leitura por incompatibilidade de schema", async (errors) => {
    await expect(readMonthlyAudit(simulate(errors), "2026-12")).rejects.toBeDefined();
  });
  it("só mantém o job sem acompanhamento quando a relação da 0118 inexiste", async () => {
    const failure = missingTable("payout_sync_runs");
    const insert = () => ({
      select: () => ({ single: async () => ({ error: failure, data: null }) }),
    });
    const db = { from: () => ({ insert }) } as unknown as Parameters<typeof trackJob>[0];
    const job = vi.fn(async () => ({
      properties: 1,
      failedProperties: 0,
      imported: 1,
      updated: 0,
      failed: 0,
      privateData: "privado",
    }));
    const result = await trackJob(db, job);
    expect(result).toMatchObject({ ok: true, tracked: false, imported: 1 });
    expect(result).not.toHaveProperty("privateData");
    failure.code = "42501";
    await expect(trackJob(db, job)).rejects.toThrow(/iniciar acompanhamento/);
    expect(job).toHaveBeenCalledTimes(1);
  });
});
