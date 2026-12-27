import { QueryClient } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { dashboardPayoutQuery, dashboardPortfolioQuery } from "./dashboard";

const db = vi.hoisted(() => ({
  from: vi.fn().mockReturnThis(),
  select: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  in: vi.fn().mockReturnThis(),
  gte: vi.fn().mockReturnThis(),
  lte: vi.fn(),
  not: vi.fn().mockReturnThis(),
  range: vi.fn(),
}));
vi.mock("../stayo-central/payout-catalog.functions", () => ({
  readPayoutCatalog: async () => ({ ready: [{ id: "a" }] }),
}));
vi.mock("../../integrations/supabase/client", () => ({ supabase: db }));
beforeEach(() => vi.clearAllMocks());
const row = {
  id: "a",
  status: "ativo",
  operational_status: "implantacao",
  core_property_id: "core",
};

it("mantém a classificação e a elegibilidade de repasse independentes", async () => {
  db.range.mockResolvedValueOnce({
    data: [
      row,
      { ...row, id: "b", status: "em_implantacao", operational_status: "operacao" },
      { ...row, id: "c", operational_status: null, core_property_id: null },
    ],
    count: 3,
  });
  const result = await new QueryClient().fetchQuery(dashboardPortfolioQuery(false));
  expect(result.operating).toBe(1);
  expect(result.implementing.map((p) => p.id)).toEqual(["a"]);
  expect(result.payout.map((p) => p.id)).toEqual(["a", "b"]);
  expect(db.select.mock.calls[0]?.[0]).not.toMatch(/owner|phone|notes|address/);
});

it("evita mostrar uma carteira vazia quando a consulta está incompleta", async () => {
  db.range.mockResolvedValueOnce({ data: [], count: 3 });
  await expect(new QueryClient().fetchQuery(dashboardPortfolioQuery(false))).rejects.toThrow(
    /incompleta/,
  );
});

it("consulta vínculos sem exigir a última etapa comercial antes da conferência", async () => {
  db.range.mockResolvedValueOnce({ data: [], count: 0 });
  await new QueryClient().fetchQuery(dashboardPortfolioQuery(true));
  expect(db.eq).not.toHaveBeenCalledWith("status", "ativo");
  expect(db.not).toHaveBeenCalledWith("core_property_id", "is", null);
});

function payoutResults(reservations: unknown[], count = reservations.length) {
  const empty = { data: [], count: 0 };
  db.lte.mockResolvedValueOnce({ data: reservations, count }).mockResolvedValueOnce(empty);
  db.eq.mockResolvedValueOnce(empty);
  db.in
    .mockReturnThis()
    .mockReturnValueOnce(db)
    .mockReturnValueOnce(db)
    .mockReturnValueOnce(db)
    .mockResolvedValueOnce(empty);
}

it("não apresenta imóveis sem movimento como repasses em dia", async () => {
  payoutResults([]);
  const result = await new QueryClient().fetchQuery(dashboardPayoutQuery("2026-11", ["a"]));
  expect(result).toEqual([]);
  expect(db.select.mock.calls[0]?.[0]).not.toMatch(/cpf|document|phone|address/);
});

it("rejeita o resumo quando a consulta de repasses está truncada", async () => {
  payoutResults([], 1);
  await expect(
    new QueryClient().fetchQuery(dashboardPayoutQuery("2026-11", ["a"])),
  ).rejects.toThrow(/incompleta/);
});

it("mantém uma reserva sem recebível em conferência mesmo sem valor", async () => {
  payoutResults([
    {
      implementation_id: "a",
      checkin_date: "2026-11-21",
      payout_flow: "stayo",
      missing_amounts: ["receivable_unavailable"],
    },
  ]);
  const result = await new QueryClient().fetchQuery(dashboardPayoutQuery("2026-11", ["a", "b"]));
  expect(result).toMatchObject([{ implementationId: "a", state: "preliminar" }]);
  expect(db.in).toHaveBeenCalledWith("implementation_id", ["a"]);
});
