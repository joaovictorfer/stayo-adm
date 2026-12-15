import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  inPeriod,
  linkedProperties,
  operationalStay,
  operationalStayQuery,
  operationalStaysQuery,
  PortfolioAccessError,
  stayCalendarLabel,
} from "./portfolio";
import { readPortfolioPages } from "./portfolio-pages";

const db = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  order: vi.fn(),
  not: vi.fn(),
  or: vi.fn(),
  maybeSingle: vi.fn(),
  range: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: db }));
vi.mock("./supabase-client", () => ({ isSupabaseConfigured: () => true }));

const id = "10000000-1111-4111-9111-111111111111";
const core = "20000000-2222-4222-9222-222222222222";
const fixture = {
  id,
  nickname: "Unidade Alfa",
  code: "IMP-TESTE",
  city: "Canela",
  unit: "101",
  condominium_id: "50000000-5555-4555-9555-555555555555",
  condominium_name: "Modelo",
  capacity: 4,
  core_property_id: core,
  operational_status: "implantacao",
  status: "ativo" as const,
  updated_at: "2026-12-12T20:00:00Z",
};
const stay = {
  id: "30000000-3333-4333-9333-333333333333",
  implementation_id: id,
  implementation_projects: fixture,
  central_reservation_id: null,
  reservation_code: "RSV-TESTE",
  channel: "direto",
  checkin_date: "2026-12-13",
  checkout_date: "2026-12-16",
  updated_at: fixture.updated_at,
};

describe("Leitura completa de carteiras", () => {
  it("só retorna vazio com contagem confirmada", async () => {
    await expect(
      readPortfolioPages(async () => ({ count: 0, data: [], error: null })),
    ).resolves.toEqual([]);
  });
  it("avança pela quantidade recebida, mesmo com limite menor no servidor", async () => {
    const row = (from: number) => ({ id: String(from) });
    await expect(
      readPortfolioPages(async (from) => ({ count: 3, data: [row(from)], error: null })),
    ).resolves.toEqual([row(0), row(1), row(2)]);
  });
  it.each([
    { count: null, data: [{ id }] },
    { count: 1, data: [] },
    { count: 0, data: [{ id }] },
    { count: 2, data: [{ id }] },
    { count: 1, data: null },
  ])("recusa retorno inconsistente ou repetido %#", async (response) => {
    await expect(readPortfolioPages(async () => ({ ...response, error: null }))).rejects.toThrow(
      "Leitura incompleta",
    );
  });
  it("recusa alteração de contagem entre páginas", async () => {
    await expect(
      readPortfolioPages(async (from) => ({
        count: from ? 3 : 2,
        data: [{ id: String(from) }],
        error: null,
      })),
    ).rejects.toThrow("Leitura incompleta");
  });
  it("propaga a falha da fonte", async () => {
    await expect(
      readPortfolioPages(async () => ({ data: [], count: 0, error: new Error("offline") })),
    ).rejects.toThrow("offline");
  });
});

describe("Vínculos e períodos", () => {
  it("mantém IDs distintos e usa a classificação operacional, mesmo com cadastro ativo", () => {
    expect(linkedProperties([fixture])[0]).toMatchObject({
      id: core,
      implementationId: id,
      condominiumId: fixture.condominium_id,
      name: fixture.nickname,
      operationalStatus: "implantacao",
      status: "ativo",
    });
  });
  it("recusa vínculo ausente ou ambíguo", () => {
    expect(() => linkedProperties([{ ...fixture, core_property_id: null }])).toThrow();
    expect(() => linkedProperties([fixture, { ...fixture, id: "outro" }])).toThrow();
  });
  it("não transforma uma referência local em imóvel ou reserva oficial", () => {
    const row = operationalStay({ ...stay, implementation_projects: null });
    expect(row).toMatchObject({
      propertyId: null,
      propertyName: null,
      centralId: null,
      implementationId: id,
    });
  });
  it("não deixa reservas de ontem ou do 31º dia passarem como chegadas dos próximos 30 dias", () => {
    const row = operationalStay(stay);
    expect(inPeriod(row, "30dias", "2026-12-14")).toBe(false);
    expect(inPeriod(row, "30dias", "2026-11-14")).toBe(true);
    expect(inPeriod(row, "30dias", "2026-11-13")).toBe(false);
  });
  it("não conta a saída como mais uma noite e a mantém na agenda do dia", () => {
    const row = operationalStay(stay);
    expect(inPeriod(row, "abertas", row.checkout)).toBe(true);
    expect(inPeriod(row, "inhouse", row.checkout)).toBe(false);
    expect(inPeriod(row, "inhouse", row.checkin)).toBe(true);
    expect(inPeriod(row, "arquivadas", "2026-12-17")).toBe(true);
    expect(stayCalendarLabel(row, row.checkout)).toBe("Saída hoje");
  });
  it("não interpreta período inválido como ausência de próxima reserva", () => {
    expect(() => operationalStay({ ...stay, checkin_date: "2026-02-30" })).toThrow();
    expect(() => operationalStay({ ...stay, checkout_date: "2026-12-12" })).toThrow();
  });
});

describe("Reserva na agenda do Admin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.from.mockReturnValue(db);
    db.select.mockReturnValue(db);
    db.order.mockReturnValue(db);
    db.not.mockReturnValue(db);
    db.or.mockReturnValue(db);
  });
  it.each([null, false, "true"])("recusa autorização sem confirmação %#", async (data) => {
    db.rpc.mockResolvedValue({ data, error: null });
    await expect(operationalStaysQuery().queryFn?.({} as never)).rejects.toBeInstanceOf(
      PortfolioAccessError,
    );
    expect(db.from).not.toHaveBeenCalled();
  });
  it("lê exclusivamente campos operacionais e não descarta estadia sem recebível", async () => {
    db.rpc.mockResolvedValue({ data: true, error: null });
    db.range.mockResolvedValue({ data: [stay], count: 1, error: null });
    await expect(operationalStaysQuery().queryFn?.({} as never)).resolves.toEqual([
      operationalStay(stay),
    ]);
    expect(db.from).toHaveBeenCalledWith("payout_reservations");
    expect(db.not).toHaveBeenCalledWith("missing_amounts", "cs", "{central_cancelled_or_blocked}");
    expect(db.select.mock.calls[0]?.[0]).not.toMatch(
      /guest|cpf|notes|amount|cents|document|phone|email|\*/i,
    );
  });
  it("aplica a mesma exclusão no detalhe por UUID local ou do APP", async () => {
    db.rpc.mockResolvedValue({ data: true, error: null });
    db.maybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(operationalStayQuery(id).queryFn?.({} as never)).resolves.toBeNull();
    expect(db.not).toHaveBeenCalledWith("missing_amounts", "cs", "{central_cancelled_or_blocked}");
    expect(db.or).toHaveBeenCalledWith(`id.eq.${id},central_reservation_id.eq.${id}`);
  });
});
