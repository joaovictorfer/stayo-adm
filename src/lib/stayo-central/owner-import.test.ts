import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readOwnerCandidates, resolveLocalOwner, selectCurrentOwner } from "./owner-import";
import {
  importCentralOwners,
  syncCentralReservations,
  syncCentralReservationsYear,
  syncUpcomingReservations,
} from "./sync.functions";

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
const central = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("./http.server", () => ({ createCentralHttp: () => central }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("STAYO_API_TOKEN", "synthetic");
});
afterEach(() => vi.unstubAllEnvs());

const propertyId = "aa111111-1111-4111-8111-111111111111";
const externalId = "bb222222-2222-4222-8222-222222222222";
const otherId = "33333333-3333-4333-8333-333333333333";
const link = {
  property_id: propertyId,
  role: "titular",
  status: "ativo",
  start_date: "2025-01-01",
  end_date: null,
};
const owner = {
  id: externalId,
  full_name: "Pessoa simulada",
  document: "confidencial",
  is_active: true,
  properties: [link],
};
const project = {
  id: "ficha",
  code: "IMP-1",
  owner_id: null,
  core_property_id: propertyId,
  core_owner_id: null,
  updated_at: "2026-01-02T12:00:00Z",
  implementation_owners: [],
};
const record = { id: "local", core_owner_id: externalId, lifecycle_status: "ativo" };
const current = (rows: unknown[], id: string | null = null) =>
  selectCurrentOwner({ ...project, core_owner_id: id }, readOwnerCandidates(rows), "2026-06-30");

describe("Titularidade no APP", () => {
  it("aceita o vínculo ativo iniciado hoje, com fim em aberto ou no fim da vigência", () => {
    for (const end_date of [null, "2026-06-30"]) {
      const selected = current([
        { ...owner, properties: [{ ...link, start_date: "2026-06-30", end_date }] },
      ]);
      expect(selected.owner?.id).toBe(owner.id);
      expect(selected.owner).not.toHaveProperty("document");
    }
  });
  it.each([
    { role: null },
    { role: "representante" },
    { role: "beneficiario_financeiro" },
    { role: "administrador" },
    { role: "coproprietario" },
    { role: "desconhecido" },
    { status: null },
    { status: "pendente" },
    { start_date: null },
    { start_date: "2026-02-29" },
    { start_date: "2026-07-01" },
    { end_date: "2025-12-31" },
    { end_date: "2024-12-31" },
    { property_id: otherId, property_name: propertyId },
  ])("não aceita vínculo incompleto, não vigente ou impreciso %o", (patch) => {
    expect(
      current([{ ...owner, properties: [{ ...link, ...patch }] }], externalId).reason,
    ).toBeTruthy();
  });
  it("normaliza UUIDs antes de comparar vínculos e verificar duplicatas", () => {
    const mixed = {
      ...owner,
      id: externalId.toUpperCase(),
      properties: [{ ...link, property_id: propertyId.toUpperCase() }],
    };
    expect(current([mixed], externalId).owner?.id).toBe(externalId);
    expect(() => readOwnerCandidates([owner, mixed])).toThrow(/repetida/);
  });
  it("não usa apenas o UUID do titular ou um candidato arbitrário", () => {
    expect(current([owner], otherId).reason).toBeTruthy();
    expect(current([{ ...owner, is_active: null }]).reason).toBeTruthy();
    expect(current([{ ...owner, is_active: false }]).reason).toBeTruthy();
    for (const role of ["titular", null]) {
      const other = { ...owner, id: otherId, properties: [{ ...link, role }] };
      for (const rows of [
        [owner, other],
        [other, owner],
      ])
        expect(current(rows, externalId).reason).toBeTruthy();
    }
    expect(current([{ ...owner, properties: [link, link] }]).reason).toBeTruthy();
  });
  it("não promove um coproprietário e encaminha papéis incertos para revisão", () => {
    const second = (role: string) => ({ ...owner, id: otherId, properties: [{ ...link, role }] });
    expect(current([second("co_owner"), owner]).owner?.id).toBe(externalId);
    expect(current([owner, second("beneficiario_financeiro")]).reason).toBeTruthy();
    expect(current([{ ...owner, properties: [{ ...link, status: "active" }] }]).owner?.id).toBe(
      externalId,
    );
  });
  it("distingue o vínculo anterior do vínculo vigente", () => {
    const old = { ...owner, id: otherId, properties: [{ ...link, end_date: "2026-06-29" }] };
    expect(current([old, owner]).owner?.id).toBe(externalId);
  });
  it("recusa uma resposta truncada ou repetida antes de gravar", () => {
    for (const rows of [
      [owner, owner],
      [owner, { ...owner, id: otherId, properties: null }],
      [{ ...owner, properties: [{ ...link, property_id: null }] }],
    ])
      expect(() => readOwnerCandidates(rows)).toThrow(/incompleta/);
  });
});

describe("Compatibilidade da carteira local", () => {
  it("preserva vínculo prévio sem origem comprovada, partes divergentes e registros arquivados", () => {
    expect(
      resolveLocalOwner({ ...project, owner_id: "legado" }, externalId, []).reason,
    ).toBeTruthy();
    expect(
      resolveLocalOwner(
        { ...project, implementation_owners: [{ owner_id: "outro", role: "proprietario" }] },
        externalId,
        [record],
      ).reason,
    ).toBeTruthy();
    expect(resolveLocalOwner(project, externalId, [record, record]).reason).toBeTruthy();
    expect(
      resolveLocalOwner(project, externalId, [{ ...record, lifecycle_status: "inativo" }]).reason,
    ).toBeTruthy();
    expect(
      resolveLocalOwner(project, externalId, [{ ...record, lifecycle_status: "desconhecido" }])
        .reason,
    ).toBeTruthy();
    expect(resolveLocalOwner({ ...project, owner_id: record.id }, externalId, [record]).id).toBe(
      record.id,
    );
  });
});

function simulation({
  rows = [owner],
  projects = [project],
  count = projects.length,
  stale = false,
  create = false,
  duplicate = false,
}: {
  rows?: unknown[];
  projects?: (typeof project)[];
  count?: number | null;
  stale?: boolean;
  create?: boolean;
  duplicate?: boolean;
} = {}) {
  central.get.mockResolvedValue({
    ok: true,
    data: {
      data: {
        items: rows,
        page: { count: rows.length, limit: 100, has_more: false, next_cursor: null },
      },
    },
  });
  const records = create ? [] : [record];
  const scopes: Record<string, unknown>[] = [];
  const update = vi.fn(() => {
    const scope: Record<string, unknown> = {};
    scopes.push(scope);
    const where = (key: string, value: unknown) => {
      scope[key] = value;
      return write;
    };
    const write = {
      eq: where,
      is: where,
      select: () => ({
        maybeSingle: () => ({ data: stale ? null : { id: scope["id"] }, error: null }),
      }),
    };
    return write;
  });
  const insert = vi.fn(() => ({
    select: () => ({
      single: () => {
        records.push(record);
        if (duplicate) records.push({ ...record, id: "concorrente" });
        return { data: { id: record.id }, error: null };
      },
    }),
  }));
  const db = {
    rpc: vi.fn(async (_name: string, { roles }: { roles: string[] }) => ({
      data: roles.includes("admin"),
      error: null,
    })),
    from: (table: string) => {
      if (table === "implementation_projects")
        return { select: () => ({ not: () => ({ data: projects, count, error: null }) }), update };
      if (table === "owner_records")
        return {
          select: () => ({ eq: () => ({ data: records, count: records.length, error: null }) }),
          insert,
        };
      throw Error("Consulta inesperada");
    },
  };
  const run = () =>
    (
      importCentralOwners as unknown as (
        args: unknown,
      ) => Promise<Awaited<ReturnType<typeof importCentralOwners>>>
    )({ context: { supabase: db } });
  return { run, scopes, update, insert };
}

describe("Permissões de sincronização no servidor", () => {
  it.each(["operations", "viewer", "commercial", "finance", "", "erro", "inativo"])(
    "nega a importação a %s antes de ler fichas ou o APP",
    async (role) => {
      const rpc = vi.fn(async (_name: string, { roles }: { roles: string[] }) => ({
        data: role === "erro" || roles.includes(role),
        error: role === "erro" ? { message: "Falha" } : null,
      }));
      const from = vi.fn();
      const run = importCentralOwners as unknown as (input: unknown) => Promise<unknown>;
      await expect(run({ context: { supabase: { rpc, from } } })).rejects.toThrow(
        /Acesso restrito/,
      );
      expect(rpc).toHaveBeenCalledWith("has_admin_role", { roles: ["super_admin", "admin"] });
      expect(from).not.toHaveBeenCalled();
      expect(central.get).not.toHaveBeenCalled();
    },
  );
  it("exige acesso aos repasses nas três ações manuais de reservas", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    const from = vi.fn();
    for (const fn of [
      syncCentralReservations,
      syncCentralReservationsYear,
      syncUpcomingReservations,
    ]) {
      const run = fn as unknown as (input: unknown) => Promise<unknown>;
      await expect(run({ context: { supabase: { rpc, from } } })).rejects.toThrow(
        /conferir os repasses/,
      );
    }
    expect(rpc.mock.calls).toEqual(
      Array(3).fill(["has_admin_role", { roles: ["super_admin", "admin", "finance"] }]),
    );
    expect(from).not.toHaveBeenCalled();
    expect(central.get).not.toHaveBeenCalled();
  });
});

describe("Importação manual", () => {
  it("reutiliza um único cadastro oficial para dois imóveis e separa a terceira ficha", async () => {
    const projects = [
      project,
      { ...project, id: "B", core_property_id: otherId },
      { ...project, id: "C", core_property_id: "44444444-4444-4444-8444-444444444444" },
    ];
    const rows = [{ ...owner, properties: [link, { ...link, property_id: otherId }] }];
    const { run, insert, update, scopes } = simulation({ projects, rows, create: true });
    expect(await run()).toMatchObject({
      linkedProperties: 3,
      created: 1,
      linked: 2,
      review: [{ id: "C" }],
    });
    expect(scopes).toMatchObject([
      { id: project.id, core_property_id: propertyId },
      { id: "B", core_property_id: otherId },
    ]);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(update.mock.calls).toEqual(
      Array(2).fill([{ owner_id: record.id, core_owner_id: externalId }]),
    );
  });
  it("não grava se uma página posterior estiver incompleta", async () => {
    const { run, insert, update } = simulation();
    central.get
      .mockResolvedValueOnce({
        ok: true,
        data: {
          data: {
            items: [owner],
            page: { count: 1, limit: 1, has_more: true, next_cursor: "next" },
          },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          data: { items: [], page: { count: 1, limit: 1, has_more: false, next_cursor: null } },
        },
      });
    await expect(run()).rejects.toThrow(/Paginação/);
    expect(insert).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
  it("solicita revisão sem expor dados da pessoa", async () => {
    const { run, insert, update } = simulation({ rows: [owner, { ...owner, id: otherId }] });
    const result = await run();
    expect(result.review).toEqual([
      { id: project.id, code: project.code, reason: expect.any(String) },
    ]);
    expect(JSON.stringify(result)).not.toContain(owner.full_name);
    expect(insert).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
  it("só atualiza o imóvel, versão e identificadores conferidos", async () => {
    const { run, scopes, update, insert } = simulation();
    expect(await run()).toMatchObject({ linked: 1, created: 0, review: [] });
    expect(scopes[0]).toEqual({
      id: project.id,
      updated_at: project.updated_at,
      core_property_id: propertyId,
      owner_id: null,
      core_owner_id: null,
    });
    expect(update).toHaveBeenCalledWith({ owner_id: record.id, core_owner_id: externalId });
    expect(insert).not.toHaveBeenCalled();
  });
  it("não conta uma gravação que perdeu a disputa pela ficha", async () => {
    const { run } = simulation({ stale: true });
    const result = await run();
    expect(result.linked).toBe(0);
    expect(result.review).toHaveLength(1);
  });
  it("não vincula se a criação revelar um cadastro concorrente", async () => {
    const { run, insert, update } = simulation({ create: true, duplicate: true });
    const result = await run();
    expect(insert).toHaveBeenCalledWith({
      name: owner.full_name,
      email: null,
      phone: null,
      core_owner_id: externalId,
    });
    expect(result.linked).toBe(0);
    expect(result.review).toHaveLength(1);
    expect(update).not.toHaveBeenCalled();
  });
  it("exige contagem exata mesmo quando a consulta local não retorna fichas", async () => {
    const { run } = simulation({ projects: [], count: null });
    await expect(run()).rejects.toThrow(/conferir todos/);
    expect(central.get).not.toHaveBeenCalled();
    await expect(simulation({ projects: [] }).run()).resolves.toMatchObject({
      linkedProperties: 0,
    });
    expect(central.get).not.toHaveBeenCalled();
  });
  it("interrompe uma leitura parcial antes de qualquer alteração", async () => {
    const { run, update, insert } = simulation({ count: 2 });
    await expect(run()).rejects.toThrow(/conferir todos/);
    expect(update).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });
});
