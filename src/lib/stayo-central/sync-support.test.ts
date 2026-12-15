import { describe, expect, it, vi } from "vitest";
import { mapSyncPool, validateSyncPage } from "./sync-support";
import { runSyncPeriods, type PeriodResult } from "./sync-periods";
import { listAll } from "./sync.server";
import { computeStatement } from "../payout-statement";

describe("integridade e concorrência da busca", () => {
  it("limita a seis consultas simultâneas (três reservas)", async () => {
    let active = 0, peak = 0;
    const get = async () => { active++; peak = Math.max(peak, active); await new Promise(resolve => setTimeout(resolve, 1)); active--; };
    await mapSyncPool(Array.from({ length: 10 }, (_, i) => i), async () => { await Promise.all([get(), get()]); });
    expect(peak).toBe(6); expect(active).toBe(0);
  });
  it("interrompe no limite de 20 páginas em vez de aceitar lista truncada", async () => {
    let page = 0;
    const property_id = "55555555-5555-4555-8555-555555555555";
    const get = vi.fn(async () => {
      page++;
      const item = {
        id: "55555555-5555-4555-8555-" + String(page).padStart(12, "0"),
        updated_at: new Date(Date.UTC(2026, 9, 15) - page).toISOString(),
        reservation_code: null,
        external_reservation_id: null,
        guest_name: null,
        property_id,
        status: "confirmed",
        cancelled_at: null,
        is_block: false,
        checkin_date: "2026-11-01",
        checkout_date: "2026-11-02",
        channel: "direta",
      };
      return {
        ok: true,
        data: {
          meta: { request_id: "test", api_version: "v1" },
          data: {
            items: [item],
            page: {
              count: 1,
              limit: 1,
              has_more: true,
              next_cursor: Buffer.from(item.updated_at + "|" + item.id).toString("base64url"),
            },
          },
        },
      };
    });
    await expect(listAll({ get }, "reservations", { property_id, limit: "1" })).rejects.toThrow(
      "limite de páginas",
    );
    expect(get).toHaveBeenCalledTimes(20);
  });
  it("rejeita reserva ou cursor repetido e paginação sem continuação", () => {
    expect(() => validateSyncPage({ items: [{ id: "same" }, { id: "same" }], page: { has_more: false } }, new Set(), new Set())).toThrow("repetida");
    expect(() => validateSyncPage({ items: [], page: { has_more: true, next_cursor: "same" } }, new Set(), new Set(["same"]))).toThrow("repetida");
    expect(() => validateSyncPage({ items: [], page: { has_more: true } }, new Set(), new Set())).toThrow("incompleta");
  });
  it("continua após falha de um mês e repete só o mês que falhou", async () => {
    const updates: PeriodResult[] = [];
    const run = vi.fn(async (month: string) => { if (month === "2026-02") throw new Error("Consulta falhou"); return month; });
    await runSyncPeriods(["2026-01", "2026-02", "2026-03"], run, r => updates.push(r), value => ({ failed: false, detail: value }));
    expect(updates.filter(r => r.status === "done").map(r => r.month)).toEqual(["2026-01", "2026-03"]);
    const failed = updates.filter(r => r.status === "failed").map(r => r.month);
    run.mockClear(); run.mockImplementation(async month => month);
    await runSyncPeriods(failed, run, r => updates.push(r), value => ({ failed: false, detail: value }));
    expect(run).toHaveBeenCalledTimes(1); expect(run).toHaveBeenCalledWith("2026-02");
  });
  it("modalidade de repasse pendente impede fechamento definitivo", () => {
    expect(computeStatement("2026-07", 20, [{ payout_flow: "stayo", checkin_date: "2026-07-01", gross_cents: 100000, cleaning_cents: 0, platform_fee_cents: 0, owner_direct_cents: 0, missing_amounts: ["payout_flow_pending"] }], [], []).isFinalBalance).toBe(false);
  });
});