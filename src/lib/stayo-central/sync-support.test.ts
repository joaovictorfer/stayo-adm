import { describe, expect, it, vi } from "vitest";
import { mapSyncPool, validateReservationList, validateSyncPage } from "./sync-support";
import { oid, pid, reservationFixture, rid } from "./fixtures.test-support";
import { runSyncPeriods, type PeriodResult } from "./sync-periods";
import { listAll } from "./sync.server";
import { computeStatement } from "../payout-statement";

const singlePage = { count: 1, limit: 100, has_more: false, next_cursor: null };

describe("integridade e concorrência da busca", () => {
  it("limita a seis consultas simultâneas (três reservas)", async () => {
    let active = 0,
      peak = 0;
    const get = async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active--;
    };
    await mapSyncPool(
      Array.from({ length: 10 }, (_, i) => i),
      async () => {
        await Promise.all([get(), get()]);
      },
    );
    expect(peak).toBe(6);
    expect(active).toBe(0);
  });
  it("interrompe no limite de 20 páginas em vez de aceitar lista truncada", async () => {
    let page = 0;
    const get = vi.fn(async () => {
      page++;
      return {
        ok: true,
        data: {
          data: {
            items: [{ id: rid.slice(0, -2) + String(page).padStart(2, "0") }],
            page: { ...singlePage, has_more: true, next_cursor: String(page) },
          },
        },
      };
    });
    await expect(listAll({ get }, "reservations")).rejects.toThrow("limite de páginas");
    expect(get).toHaveBeenCalledTimes(20);
  });
  it("rejeita reserva ou cursor repetido e paginação sem continuação", () => {
    const items = [{ id: rid }];
    expect(() =>
      validateSyncPage(
        { items: [...items, ...items], page: { ...singlePage, count: 2 } },
        new Set(),
        new Set(),
      ),
    ).toThrow("repetida");
    expect(() => validateSyncPage({ items, page: singlePage }, new Set([rid]), new Set())).toThrow(
      "repetida",
    );
    expect(() =>
      validateSyncPage(
        { items, page: { ...singlePage, has_more: true, next_cursor: "same" } },
        new Set(),
        new Set(["same"]),
      ),
    ).toThrow("repetida");
    expect(() =>
      validateSyncPage({ items, page: { ...singlePage, has_more: true } }, new Set(), new Set()),
    ).toThrow("incompleta");
  });
  it.each([
    { items: [], page: singlePage },
    { items: [{ id: rid }], page: { ...singlePage, count: 0 } },
    { items: [{ id: rid }, { id: oid }], page: { ...singlePage, count: 2, limit: 1 } },
    { items: [], page: { has_more: false } },
    { items: [], page: { ...singlePage, count: 0, has_more: true, next_cursor: "more" } },
    { items: [{ id: rid }], page: { ...singlePage, next_cursor: "more" } },
    { items: [{ id: rid }], page: { ...singlePage, has_more: true, next_cursor: "   " } },
    { items: [{ id: "" }], page: singlePage },
  ])("rejeita contagem, limite, id ou continuação inconsistente %#", (data) => {
    expect(() => validateSyncPage(data, new Set(), new Set())).toThrow("Paginação");
  });
  it("distingue lista vazia completa de continuação interrompida", () => {
    const empty = { items: [], page: { ...singlePage, count: 0 } };
    expect(validateSyncPage(empty, new Set(), new Set())).toEqual({ items: [], cursor: null });
    expect(() => validateSyncPage(empty, new Set([rid]), new Set(["more"]))).toThrow("Paginação");
  });
  it.each(["owners", "properties"] as const)(
    "preserva os campos de %s nas páginas válidas",
    async (resource) => {
      const items = [
        { id: oid, name: "Exemplo" },
        { id: pid, name: "Outro" },
      ];
      const get = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          data: {
            data: {
              items: items.slice(0, 1),
              page: { ...singlePage, has_more: true, next_cursor: "next" },
            },
          },
        })
        .mockResolvedValueOnce({
          ok: true,
          data: { data: { items: items.slice(1), page: singlePage } },
        });
      expect(await listAll({ get }, resource)).toEqual(items);
      expect(get).toHaveBeenCalledTimes(2);
    },
  );
  it("continua após falha de um mês e repete só o mês que falhou", async () => {
    const updates: PeriodResult[] = [];
    const run = vi.fn(async (month: string) => {
      if (month === "2026-02") throw new Error("Consulta falhou");
      return month;
    });
    await runSyncPeriods(
      ["2026-01", "2026-02", "2026-03"],
      run,
      (r) => updates.push(r),
      (value) => ({ failed: false, detail: value }),
    );
    expect(updates.filter((r) => r.status === "done").map((r) => r.month)).toEqual([
      "2026-01",
      "2026-03",
    ]);
    const failed = updates.filter((r) => r.status === "failed").map((r) => r.month);
    run.mockClear();
    run.mockImplementation(async (month) => month);
    await runSyncPeriods(
      failed,
      run,
      (r) => updates.push(r),
      (value) => ({ failed: false, detail: value }),
    );
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith("2026-02");
  });
  it("modalidade de repasse pendente impede fechamento definitivo", () => {
    expect(
      computeStatement(
        "2026-07",
        20,
        [
          {
            payout_flow: "stayo",
            checkin_date: "2026-07-01",
            gross_cents: 100000,
            cleaning_cents: 0,
            platform_fee_cents: 0,
            owner_direct_cents: 0,
            missing_amounts: ["payout_flow_pending"],
          },
        ],
        [],
        [],
      ).isFinalBalance,
    ).toBe(false);
  });
});

describe("validação antes da conciliação mensal de reservas", () => {
  const reservation = reservationFixture();
  it.each([
    { id: "malformed" },
    { id: "AAAAAAAA-1111-4111-8111-111111111111" },
    { property_id: null },
    { property_id: oid },
    { status: null },
    { status: "unknown" },
    { cancelled_at: "2020-01-01T01:00:00Z" },
    { checkin_date: undefined },
    { checkout_date: "2026-02-29" },
    { checkout_date: "2019-12-31" },
    { is_block: "false" },
    { channel: 9 },
  ])("interrompe a lista toda ao encontrar item inconsistente %#", (patch) => {
    const invalidRow = { ...reservation, id: oid, ...patch };
    expect(() => validateReservationList([reservation, invalidRow], pid)).toThrow(
      "Lista de reservas",
    );
  });
  it("rejeita ausência de vínculo e reserva repetida mesmo no cache", () => {
    expect(() => validateReservationList([], null)).toThrow("Lista de reservas");
    expect(() => validateReservationList([reservation, reservation], pid)).toThrow(
      "Lista de reservas",
    );
  });
  it("preserva os estados da origem, bloqueios e saídas no mesmo dia", () => {
    for (const status of ["confirmed", "pending", "in_progress", "finished", "cancelled"]) {
      expect(() => validateReservationList([{ ...reservation, status }], pid)).not.toThrow();
    }
    expect(() =>
      validateReservationList(
        [{ ...reservation, is_block: true, checkout_date: reservation.checkin_date }],
        pid,
      ),
    ).not.toThrow();
  });
});
