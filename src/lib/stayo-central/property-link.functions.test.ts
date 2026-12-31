import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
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
vi.mock("./consumer.server", () => ({
  createCentralConsumer: () => ({}),
  CENTRAL_PRODUCTION_ENABLED: true,
}));
vi.mock("./http.server", () => ({ createCentralHttp: () => ({ get }) }));

import { linkAppProperty } from "./property-link.functions";

const id = "11111111-1111-4111-8111-111111111111";
const candidate = "22222222-2222-4222-8222-222222222222";
const other = "33333333-3333-4333-8333-333333333333";
const version = "2026-12-31T04:30:00.000Z";
const remote = {
  id: candidate,
  name: "Ravena A206",
  code: "IMV-00028",
  property_code: "RV-A206",
  status: "active",
  address: { street: "Rua de teste" },
  owners: [],
};
const local = {
  id,
  core_property_id: null,
  core_owner_id: null,
  updated_at: version,
  nickname: "Ravena A206",
  condominium_name: "Ravena",
  unit: "A206",
  tower: "A",
  address: "Alameda de teste",
};

function fixture(patch: Record<string, unknown> = {}, race = false) {
  const insert = vi.fn();
  const write = {
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn(async () => ({
      data: race ? null : { id, core_property_id: candidate },
      error: null,
    })),
  };
  const update = vi.fn(() => write);
  const map = vi.fn().mockResolvedValue({ data: [], count: 0, error: null });
  const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
  const supabase = {
    rpc,
    from: (table: string) => {
      if (table === "audit_logs") return { insert };
      if (table !== "implementation_projects") throw new Error("Tabela inesperada");
      return {
        update,
        select: () => ({
          not: map,
          eq: () => ({ maybeSingle: async () => ({ data: { ...local, ...patch }, error: null }) }),
        }),
      };
    },
  };
  const submit = (acknowledged = true) =>
    (linkAppProperty as unknown as (input: unknown) => Promise<unknown>)({
      context: { userId: other, supabase },
      data: {
        implementationId: id,
        corePropertyId: candidate,
        expectedUpdatedAt: version,
        acknowledged,
      },
    });
  return { submit, write, insert, update, map, rpc };
}

beforeEach(() => {
  vi.stubEnv("STAYO_API_TOKEN", "apenas-teste");
  get.mockResolvedValue({ ok: true, data: { data: remote } });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("vínculo manual da ficha no servidor", () => {
  it.each([
    { unit: "D306", tower: "D - Treviso", nickname: "Vêneto D306", condominium_name: "Vêneto" },
    { unit: "A106" },
    { tower: "B" },
    { nickname: "Vêneto D306" },
  ])("impede conflito de identificação mesmo com a caixa marcada (%j)", async (patch) => {
    const f = fixture(patch);
    await expect(f.submit()).resolves.toMatchObject({ ok: false, kind: "identity_conflict" });
    expect(f.update).not.toHaveBeenCalled();
  });
  it("não aceita outro titular confirmado nem imóvel inativo", async () => {
    const f = fixture({ core_owner_id: other });
    get.mockResolvedValueOnce({
      ok: true,
      data: { data: { ...remote, owners: [{ owner_id: id, status: "ativo", role: "titular" }] } },
    });
    await expect(f.submit()).resolves.toMatchObject({ kind: "identity_conflict" });
    get.mockResolvedValueOnce({ ok: true, data: { data: { ...remote, status: "inactive" } } });
    await expect(f.submit()).resolves.toMatchObject({ kind: "not_ready" });
    expect(f.update).not.toHaveBeenCalled();
  });
  it("confirma divergência de endereço sem permitir trocar o UUID existente", async () => {
    const f = fixture();
    await expect(f.submit(false)).resolves.toMatchObject({ kind: "needs_ack" });
    await expect(f.submit()).resolves.toEqual({ ok: true });
    expect(f.update).toHaveBeenCalledOnce();
    expect(f.update).toHaveBeenCalledWith({ core_property_id: candidate });
    expect(f.write.is).toHaveBeenCalledWith("core_property_id", null);
    expect(f.write.eq).toHaveBeenCalledWith("updated_at", version);
    expect(f.write.eq).toHaveBeenCalledWith("id", id);
    expect(f.insert).toHaveBeenCalledOnce();
    const linked = fixture({ core_property_id: other });
    await expect(linked.submit()).resolves.toMatchObject({ kind: "changed" });
    expect(linked.update).not.toHaveBeenCalled();
  });
  it("recusa leitura parcial, ficha desatualizada, concorrência e falta de autorização", async () => {
    const f = fixture();
    f.map.mockResolvedValueOnce({ data: [], count: 2, error: null });
    await expect(f.submit()).resolves.toMatchObject({ kind: "unavailable" });
    f.rpc.mockResolvedValueOnce({ data: false, error: null });
    await expect(f.submit()).resolves.toMatchObject({ kind: "forbidden" });
    expect(f.update).not.toHaveBeenCalled();
    const stale = fixture({ updated_at: "2026-12-31T04:31:00Z" });
    await expect(stale.submit()).resolves.toMatchObject({ kind: "changed" });
    expect(stale.update).not.toHaveBeenCalled();
    const race = fixture({}, true);
    await expect(race.submit()).resolves.toMatchObject({ kind: "changed" });
    expect(race.insert).not.toHaveBeenCalled();
  });
});
