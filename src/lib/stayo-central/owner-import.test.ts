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
    let validate = (input: unknown) => input;
    const builder = {
      middleware: () => builder,
      inputValidator: (fn: typeof validate) => {
        validate = fn;
        return builder;
      },
      handler: (handler: (args: unknown) => unknown) => async (args: { data?: unknown }) =>
        handler("data" in args ? { ...args, data: validate(args.data) } : args),
    };
    return builder;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({ setResponseHeader: vi.fn() }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
const central = vi.hoisted(() => ({ get: vi.fn() }));
const admin = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("../../integrations/supabase/client.server", () => ({ supabaseAdmin: admin }));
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
  status: "prospect",
  owner_id: null,
  core_property_id: propertyId,
  core_owner_id: null as string | null,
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

const twoProjects = [project, { ...project, id: "B", code: "IMP-2", core_property_id: otherId }];
const portfolio = [{ ...owner, properties: [link, { ...link, property_id: otherId }] }];

function simulation({
  rows = [owner],
  projects = [project],
  count = projects.length,
  create = false,
  role = "admin",
}: {
  rows?: unknown[];
  projects?: (typeof project)[];
  count?: number | null;
  create?: boolean;
  role?: string;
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
  const writes = vi.fn();
  const linked = new Set<string>();
  admin.rpc.mockImplementation(async (name, params) => {
    expect(name).toBe("import_owner_v1");
    if (linked.has(params.p_project)) return { data: "unchanged", error: null };
    const state = records.length ? "linked" : "created";
    if (!params.p_preview) {
      writes(params);
      if (!records.length) records.push(record);
      linked.add(params.p_project);
    }
    return { data: state, error: null };
  });
  const selectAll = vi.fn(() => ({ data: projects, count, error: null }));
  const readRecords = vi.fn(() => ({
    data: records,
    count: records.length,
    error: null as null | object,
  }));
  const db = {
    rpc: vi.fn(async (_name: string, { roles }: { roles: string[] }) => ({
      data: roles.includes(role),
      error: null,
    })),
    from: (table: string) => {
      if (table === "implementation_projects") return { select: () => ({ not: selectAll }) };
      if (table === "owner_records") return { select: () => ({ eq: readRecords }) };
      throw Error("Consulta inesperada");
    },
  };
  const run = (revision?: string, userId = "actor") =>
    (
      importCentralOwners as unknown as (
        args: unknown,
      ) => Promise<Awaited<ReturnType<typeof importCentralOwners>>>
    )({
      context: { supabase: db, userId },
      data: revision === undefined ? { mode: "preview" } : { mode: "confirm", revision },
    });
  const confirm = async () => run((await run()).revision);
  return { run, confirm, writes, selectAll, readRecords, records };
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
  it.each([
    {},
    { mode: "confirm" },
    { mode: "confirm", revision: "inválida" },
    { mode: "preview", p_actor: "outro" },
    { mode: "confirm", revision: "a".repeat(64), owner_id: "outro" },
  ])("recusa dados não autorizados ou confirmação sem prévia válida %o", async (data) => {
    const run = importCentralOwners as unknown as (args: unknown) => Promise<unknown>;
    await expect(run({ data, context: {} })).rejects.toMatchObject({ name: "ZodError" });
    expect(admin.rpc).not.toHaveBeenCalled();
    expect(central.get).not.toHaveBeenCalled();
  });
  it("reutiliza um único cadastro para dois imóveis e separa a terceira ficha", async () => {
    const projects = [
      ...twoProjects,
      { ...project, id: "C", core_property_id: "44444444-4444-4444-8444-444444444444" },
    ];
    const { run, writes, records } = simulation({ projects, rows: portfolio, create: true });
    const preview = await run();
    expect(preview).toMatchObject({
      mode: "preview",
      linkedProperties: 3,
      created: 1,
      linked: 2,
      review: [{ id: "C" }],
      eligible: expect.arrayContaining(["IMP-2", "IMP-1"]),
    });
    expect(writes).not.toHaveBeenCalled();
    const result = await run(preview.revision);
    expect(result).toMatchObject({ mode: "confirm", created: 1, linked: 2, review: [{ id: "C" }] });
    expect(records).toHaveLength(1);
    expect(writes.mock.calls.map(([params]) => params)).toMatchObject(
      [
        { p_project: project.id, p_property: propertyId, p_core: externalId },
        { p_project: "B", p_property: otherId, p_core: externalId },
      ].sort((a, b) => a.p_project.localeCompare(b.p_project)),
    );
    expect(writes).toHaveBeenCalledTimes(2);
  });
  it("não grava se uma página posterior estiver incompleta", async () => {
    const { run, writes } = simulation();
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
    expect(writes).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
  });
  it("solicita revisão sem expor dados da pessoa", async () => {
    const { run, writes } = simulation({ rows: [owner, { ...owner, id: otherId }] });
    const result = await run();
    expect(result.review).toEqual([
      { id: project.id, code: project.code, reason: expect.any(String) },
    ]);
    expect(JSON.stringify(result)).not.toContain(owner.full_name);
    expect(writes).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
  });
  it("só envia à RPC o ator autenticado, a versão e os identificadores conferidos, sem regravar contatos", async () => {
    const { confirm, writes } = simulation();
    expect(await confirm()).toMatchObject({ linked: 1, created: 0, review: [] });
    expect(writes).toHaveBeenCalledWith({
      p_actor: "actor",
      p_project: project.id,
      p_property: propertyId,
      p_updated_at: project.updated_at,
      p_expected_owner: null,
      p_expected_core: null,
      p_local: record.id,
      p_core: externalId,
      p_name: null,
      p_phone: null,
      p_email: null,
      p_preview: false,
    });
  });
  it("não conta uma gravação que perdeu a disputa pela ficha", async () => {
    const { run } = simulation();
    const preview = await run();
    admin.rpc.mockResolvedValueOnce({ data: "linked" }).mockResolvedValueOnce({ data: "review" });
    expect(await run(preview.revision)).toMatchObject({
      linked: 0,
      created: 0,
      review: [{ id: project.id }],
    });
  });
  it("recusa um cadastro surgido entre prévia e confirmação sem regravar a pessoa", async () => {
    const { run, records, writes } = simulation({ create: true });
    const preview = await run();
    records.push(record);
    await expect(run(preview.revision)).rejects.toThrow(/carteira mudou/);
    expect(records).toEqual([record]);
    expect(writes).not.toHaveBeenCalled();
  });
  it("exige contagem exata mesmo quando a consulta local não retorna fichas", async () => {
    await expect(simulation({ projects: [], count: null }).run()).rejects.toThrow(/conferir todos/);
    expect(central.get).not.toHaveBeenCalled();
    await expect(simulation({ projects: [] }).run()).resolves.toMatchObject({
      linkedProperties: 0,
    });
    expect(central.get).not.toHaveBeenCalled();
  });
  it("interrompe uma leitura parcial antes de qualquer alteração", async () => {
    const { run, writes } = simulation({ count: 2 });
    await expect(run()).rejects.toThrow(/conferir todos/);
    expect(writes).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
  });
  it.each(["super_admin", "admin"])("abre a prévia global para %s sem gravar", async (role) => {
    const projects = Array.from({ length: 5 }, (_, i) => ({
      ...project,
      id: String(i),
      core_property_id: i === 0 ? propertyId : String(i),
    }));
    const { run, writes, selectAll } = simulation({ role, projects });
    const result = await run();
    expect(selectAll).toHaveBeenCalledWith("core_property_id", "is", null);
    expect(result).toMatchObject({ linkedProperties: 5, linked: 1, mode: "preview" });
    expect(result.review).toHaveLength(4);
    expect(writes).not.toHaveBeenCalled();
    expect(result.revision).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(result)).not.toContain(externalId);
  });
  it("não inclui ficha com titular divergente ou conta antiga na confirmação", async () => {
    const projects = [
      project,
      { ...project, id: "B", core_property_id: otherId, core_owner_id: otherId },
    ];
    const { confirm, writes } = simulation({ projects, rows: portfolio });
    admin.rpc.mockResolvedValue({ data: "review", error: null });
    expect(await confirm()).toMatchObject({
      linked: 0,
      review: [{ id: project.id }, { id: "B" }].sort((a, b) => a.id.localeCompare(b.id)),
    });
    expect(writes).not.toHaveBeenCalled();
    expect(admin.rpc).toHaveBeenCalledTimes(2);
  });
  it("inclui ficha ativa na abrangência e bloqueia a mudança indireta de fase", async () => {
    const { confirm } = simulation({ projects: [{ ...project, status: "ativo" }] });
    expect(await confirm()).toMatchObject({
      linkedProperties: 1,
      created: 0,
      linked: 0,
      review: [{ reason: expect.stringMatching(/fase do portal/) }],
    });
    expect(admin.rpc).not.toHaveBeenCalled();
  });
  it("a repetição não cria, vincula ou altera outra vez", async () => {
    const { confirm, writes, records } = simulation({ create: true });
    expect(await confirm()).toMatchObject({ created: 1, linked: 1 });
    const previous = structuredClone(records);
    expect(await confirm()).toMatchObject({ created: 0, linked: 0, unchanged: 1 });
    expect(writes).toHaveBeenCalledTimes(1);
    expect(records).toEqual(previous);
  });
  it("duas confirmações simultâneas contam uma única gravação", async () => {
    const { run, writes, records } = simulation({ create: true });
    const preview = await run();
    const results = await Promise.all([run(preview.revision), run(preview.revision)]);
    expect(results.reduce((n, r) => n + r.created, 0)).toBe(1);
    expect(results.reduce((n, r) => n + r.linked, 0)).toBe(1);
    expect(writes).toHaveBeenCalledTimes(1);
    expect(records).toHaveLength(1);
  });
  it("rejeita confirmação de outro ator ou de uma versão obsoleta da ficha", async () => {
    const projects = [{ ...project }];
    const { run, writes } = simulation({ projects });
    const preview = await run();
    await expect(run(preview.revision, "outro")).rejects.toThrow(/carteira mudou/);
    projects[0]!.updated_at = "2026-02-02T12:00:00Z";
    await expect(run(preview.revision)).rejects.toThrow(/carteira mudou/);
    expect(writes).not.toHaveBeenCalled();
  });
  it("falha de leitura na última ficha não deixa a primeira gravada", async () => {
    const { run, readRecords, writes } = simulation({ projects: twoProjects, rows: portfolio });
    const preview = await run();
    readRecords
      .mockReturnValueOnce({ data: [record], count: 1, error: null })
      .mockReturnValueOnce({ data: [], count: 0, error: {} });
    await expect(run(preview.revision)).rejects.toThrow(/cadastros/);
    expect(writes).not.toHaveBeenCalled();
  });
  it("sem RPC não usa as antigas escritas separadas nem devolve detalhes internos", async () => {
    const { run, writes } = simulation({ create: true });
    admin.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: "PGRST202", message: "interno" },
    });
    await expect(run()).rejects.toThrow(/^Importação indisponível/);
    expect(writes).not.toHaveBeenCalled();
  });
  it("falha parcial interrompe o lote sem repetir a gravação já confirmada", async () => {
    const { run, confirm, writes } = simulation({ projects: twoProjects, rows: portfolio });
    const preview = await run();
    const rpc = admin.rpc.getMockImplementation()!;
    let count = 0;
    admin.rpc.mockImplementation(async (name, params) => {
      if (!params.p_preview && ++count === 2) throw new Error("falha de rede");
      return rpc(name, params);
    });
    await expect(run(preview.revision)).rejects.toThrow(/indisponível/);
    expect(writes).toHaveBeenCalledTimes(1);
    expect(await confirm()).toMatchObject({ created: 0, linked: 1, unchanged: 1 });
    expect(writes).toHaveBeenCalledTimes(2);
  });
});
