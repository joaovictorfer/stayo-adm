import { describe, it, expect, vi } from "vitest";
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
import { trackJob } from "./payout-tracking.server";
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
