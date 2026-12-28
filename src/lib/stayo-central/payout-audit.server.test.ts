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
