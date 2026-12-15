import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewScope } from "../c1-review";

const mocks = vi.hoisted(() => ({ get: vi.fn(), admin: {} }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const fn = {
      middleware: () => fn,
      inputValidator: () => fn,
      handler: (handler: unknown) => handler,
    };
    return fn;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({ setResponseHeader: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (route: unknown) => route }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/cron-auth", () => import("../../integrations/supabase/cron-auth"));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: mocks.admin }));
vi.mock("@/lib/stayo-central/sync.server", () => import("./sync.server"));
vi.mock("@/lib/stayo-central/http.server", () => import("./http.server"));
vi.mock("./http.server", () => ({ createCentralHttp: () => ({ get: mocks.get }) }));

import {
  importCentralOwners,
  syncCentralReservations,
  syncCentralReservationsYear,
  syncUpcomingReservations,
} from "./sync.functions";
import { Route } from "../../routes/api/public/jobs/sync-reservations";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const project = (n: number, core: number | null = 100 + n) => ({
  id: id(n),
  code: "IMP-" + String(n).padStart(5, "0"),
  core_property_id: core === null ? null : id(core),
  core_owner_id: null as string | null,
  operational_status: n === 7 ? "nao_classificado" : n === 24 ? "implantacao" : "operacao",
  status: n === 7 ? "prospect" : "ativo",
});
const pilot = [project(15, 123), project(23, 115)];
const active: ReviewScope = {
  active: true,
  implementation_ids: [id(15), id(23)],
  core_property_ids: [id(115), id(123)],
  reservation_ids: Array.from({ length: 7 }, (_, n) => id(200 + n)),
  central_reservation_ids: Array.from({ length: 7 }, (_, n) => id(300 + n)),
  task_ids: Array.from({ length: 5 }, (_, n) => id(400 + n)),
};
const inactive: ReviewScope = {
  active: false,
  implementation_ids: [],
  core_property_ids: [],
  reservation_ids: [],
  central_reservation_ids: [],
  task_ids: [],
};
const row = (key: number, local: number) => ({
  id: id(key - 100),
  implementation_id: id(local),
  central_reservation_id: id(key),
  checkin_date: "2026-12-20",
});
type Project = ReturnType<typeof project>;
const remote = (key: number, core: number) => ({
  id: id(key),
  property_id: id(core),
  checkin_date: "2026-12-20",
  checkout_date: "2026-12-23",
  status: "confirmed",
  channel: "direta",
  reservation_code: null,
  external_reservation_id: null,
  guest_name: null,
  is_block: false,
  cancelled_at: null,
  updated_at: new Date(Date.UTC(2026, 11, 15) - key).toISOString(),
});
const send = (data: unknown) => ({
  ok: true,
  status: 200,
  data: { data, meta: { request_id: "synthetic", api_version: "v1" } },
});
const page = (items: unknown[]) =>
  send({ items, page: { count: items.length, limit: 100, has_more: false, next_cursor: null } });

function fixture(projects: Project[]) {
  const state = {
    scope: active as ReviewScope | null,
    role: "admin",
    rows: Array.from({ length: 7 }, (_, n) => row(300 + n, n < 3 ? 15 : 23)),
    remote: [] as ReturnType<typeof remote>[],
    triggerError: false,
    writeError: null as string | null,
    scopeDenied: false,
    unknownPopulation: false,
  };
  const rpc = vi.fn(async (name: string, args: { roles: string[] }) => {
    if (name === "has_admin_role") return { data: args.roles.includes(state.role), error: null };
    if (name === "c1_review_scope")
      return state.scopeDenied
        ? { data: null, error: { code: "42501", message: "conteúdo privado" } }
        : { data: structuredClone(state.scope), error: null };
    throw new Error("RPC inesperada");
  });
  // Apenas registra a mutação solicitada. O ensaio de triggers reais é separado.
  const write = vi.fn((action: string, keys: Record<string, string>) => {
    if (state.writeError && keys["implementation_id"] === id(8))
      return { error: { code: state.writeError, message: "conteúdo privado" } };
    if (state.triggerError) return { error: { code: "42501", message: "Vínculo em revisão" } };
    if (action === "insert") return { data: { id: id(500) }, error: null };
    const existing = state.rows.find(
      (r) =>
        r.id === keys["id"] &&
        r.implementation_id === keys["implementation_id"] &&
        r.central_reservation_id === keys["central_reservation_id"],
    );
    return { data: existing || null, error: null };
  });
  const result = (action: string, keys: Record<string, string>) => ({
    select: () => ({ maybeSingle: async () => write(action, keys) }),
  });
  const linked = projects.filter((p) => p.core_property_id !== null);
  const from = (table: string) => {
    if (table === "implementation_projects")
      return {
        select: () => ({
          not: async () => ({ data: linked, count: linked.length }),
          eq: (key: keyof Project, value: string) => ({
            not: async () =>
              state.unknownPopulation
                ? { data: null, error: { code: "08006" } }
                : {
                    data: linked.filter((p) => p[key] === value),
                    count: linked.filter((p) => p[key] === value).length,
                  },
            maybeSingle: async () => ({ data: projects.find((p) => p[key] === value) }),
          }),
        }),
      };
    if (table === "implementation_contract_conditions")
      return {
        select: () => ({
          eq: () => ({ limit: () => ({ maybeSingle: async () => ({ data: null }) }) }),
        }),
      };
    if (table === "payout_transfers" || table === "op_tasks")
      return {
        select: () => ({ eq: () => ({ limit: async () => ({ data: [], count: 0 }) }) }),
      };
    if (table !== "payout_reservations") throw new Error("Tabela inesperada");
    return {
      select: () => ({
        eq: (_key: string, impl: string) => ({
          limit: async () => ({
            data: structuredClone(state.rows.filter((r) => r.implementation_id === impl)),
            count: state.rows.filter((r) => r.implementation_id === impl).length,
          }),
        }),
      }),
      insert: (patch: Record<string, string>) => result("insert", patch),
      update: () => ({ match: (keys: Record<string, string>) => result("update", keys) }),
      delete: () => ({ match: (keys: Record<string, string>) => result("remove", keys) }),
    };
  };
  const supabase = { rpc, from };
  Object.assign(mocks.admin, supabase);
  mocks.get.mockImplementation(
    async (path: string, _schema: unknown, query?: { property_id: string }) => {
      if (path === "/admin/reservations")
        return page(state.remote.filter((r) => r.property_id === query?.property_id));
      if (path.endsWith("/statement")) return send({});
      if (path.startsWith("/finance/receivables/"))
        return send({
          reservation_id: path.split("/").pop(),
          financial_completeness: "complete",
          field_status: { gross: "known", cleaning: "known", channel_commission: "known" },
          values: {
            gross: { cents: 10000 },
            cleaning: { cents: 1000 },
            channel_commission: { cents: 200 },
          },
        });
      if (path.startsWith("/admin/reservations/"))
        return { ok: false, kind: "not_found", status: 404, confirmedMissing: true };
      throw new Error("Consulta inesperada");
    },
  );
  const invoke = (fn: unknown, data = {}) =>
    (fn as (args: unknown) => Promise<unknown>)({ context: { supabase, userId: id(700) }, data });
  const month = (n: number, fresh = false) =>
    invoke(syncCentralReservations, { implementationId: id(n), month: "2026-12", fresh });
  return { state, write, rpc, invoke, month };
}

const others = [project(8), ...Array.from({ length: 18 }, (_, n) => project(31 + n))];
const population = [...pilot, project(24, null), project(7), ...others];
const post = (
  Route as unknown as {
    server: { handlers: { POST(input: { request: Request }): Promise<Response> } };
  }
).server.handlers.POST;
const request = (secret: string) =>
  new Request("https://fixture.invalid", {
    method: "POST",
    headers: { authorization: "Bearer " + secret },
  });

async function scheduled() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
  return post({ request: request("test") });
}
describe("C1 · sincronização com fontes isoladas", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("STAYO_API_TOKEN", "test");
    vi.stubEnv("LOVABLE_CRON_SECRET", "test");
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        throw new Error("Rede proibida");
      }),
    );
  });
  afterEach(() => {
    expect(fetch).not.toHaveBeenCalled();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("job e abertura automática selecionam 21, pulam duas fichas e processam as outras 19", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
    const f = fixture(population);
    const before = structuredClone(f.state.rows);
    f.state.remote = [remote(501, 108), remote(502, 115), remote(503, 107)];
    const rejected = await post({ request: request("rejeitar") });
    expect(rejected.status).toBe(401);
    expect(await rejected.json()).toMatchObject({
      status: "unauthorized",
      authorizationFailures: 1,
    });
    expect(f.rpc).not.toHaveBeenCalled();

    const expected = {
      status: "contained",
      eligibleProjects: 21,
      properties: 19,
      completedProjects: others.map((p) => p.code),
      failedProjects: [],
      partialProjects: [],
      readFailures: 0,
      writeFailures: 0,
      authorizationFailures: 0,
      failedProperties: 0,
      skippedProjects: ["IMP-00015", "IMP-00023"],
      imported: 1,
      failed: 0,
    };
    const response = await post({ request: request("test") });
    expect(await response.json()).toMatchObject({ ...expected, ok: false, partial: true });
    expect(
      await f.invoke(syncUpcomingReservations, { today: "2026-12-15", months: 3 }),
    ).toMatchObject(expected);
    const listed = mocks.get.mock.calls
      .filter(([path]) => path === "/admin/reservations")
      .map((call) => call[2].property_id);
    expect(listed).toEqual([...others, ...others].map((p) => p.core_property_id));
    expect(f.write).toHaveBeenCalledTimes(2);
    expect(f.write.mock.calls.every(([, keys]) => keys["implementation_id"] === id(8))).toBe(true);
    expect(f.state.rows).toEqual(before);
  });

  it.each([
    ["23514", 1, 0],
    ["42501", 0, 1],
  ] as const)(
    "distingue erro %s em uma das 19 e mantém as outras 18",
    async (error, writes, denied) => {
      const f = fixture(population);
      f.state.remote = [remote(501, 108), remote(502, 131)];
      f.state.writeError = error;
      const response = await scheduled();
      const result = await response.json();
      expect(result).toMatchObject({
        status: "degraded",
        ok: false,
        partial: true,
        eligibleProjects: 21,
        properties: 18,
        imported: 1,
        completedProjects: others.slice(1).map((p) => p.code),
        partialProjects: [],
        failedProjects: ["IMP-00008"],
        skippedProjects: ["IMP-00015", "IMP-00023"],
        readFailures: 0,
        writeFailures: writes,
        authorizationFailures: denied,
        failedProperties: 1,
      });
      expect(result).not.toHaveProperty("issues");
      expect(JSON.stringify(result)).not.toContain("conteúdo privado");
    },
  );
  it.each([
    ["unavailable", 1, 0],
    ["forbidden", 0, 1],
  ] as const)(
    "distingue falha de leitura do Core %s de uma omissão seletiva",
    async (kind, reads, denied) => {
      fixture(population);
      mocks.get.mockResolvedValueOnce({ ok: false, kind });
      expect(await (await scheduled()).json()).toMatchObject({
        status: "degraded",
        properties: 18,
        failedProjects: ["IMP-00008"],
        partialProjects: [],
        readFailures: reads,
        writeFailures: 0,
        authorizationFailures: denied,
        failedProperties: 1,
      });
    },
  );
  it("não informa lote vazio quando a seleção de fichas falha", async () => {
    const f = fixture(population);
    f.state.unknownPopulation = true;
    const response = await scheduled();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      status: "unavailable",
      eligibleProjects: null,
      properties: 0,
      readFailures: 1,
      authorizationFailures: 0,
    });
    expect(mocks.get).not.toHaveBeenCalled();
  });
  it("recusa a ampliação do escopo antes de consultar o Core", async () => {
    const f = fixture(population);
    f.state.scope = { ...active, implementation_ids: [...active.implementation_ids, id(8)] };
    const response = await scheduled();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      status: "unavailable",
      eligibleProjects: 21,
      properties: 0,
      skippedProjects: [],
      readFailures: 1,
    });
    expect(mocks.get).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
  });

  it("não classifica escopo indisponível como contenção bem-sucedida", async () => {
    const f = fixture(population);
    f.state.scopeDenied = true;
    const response = await scheduled();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      status: "unauthorized",
      eligibleProjects: 21,
      properties: 0,
      failedProperties: 21,
      skippedProjects: [],
      readFailures: 0,
      authorizationFailures: 1,
    });
    expect(mocks.get).not.toHaveBeenCalled();
  });
  it("contabiliza a reserva protegida por competência invisível sem anunciar gravação", async () => {
    const f = fixture([project(8)]);
    f.state.writeError = "PT409";
    f.state.remote = [remote(501, 108)];
    f.state.role = "operations";
    expect(await f.month(8, true)).toMatchObject({
      imported: 0,
      updated: 0,
      protected: 1,
      failed: 0,
    });
  });
  it("identifica processamento parcial pela chave de reserva mesmo sem falha técnica", async () => {
    const f = fixture([project(8)]);
    f.state.remote = [remote(300, 108), remote(555, 108)];
    expect(await (await scheduled()).json()).toMatchObject({
      eligibleProjects: 1,
      properties: 0,
      completedProjects: [],
      partialProjects: ["IMP-00008"],
      skippedReservations: 1,
      skippedProjects: [],
      failed: 0,
      status: "contained",
    });
  });

  it.each([
    project(15, 777),
    project(23, 888),
    project(90, 115),
    project(91, 123),
    project(15, null),
  ])("bloqueia por id local ou por imóvel, inclusive no ano e no fresh · %j", async (project) => {
    const f = fixture([project]);
    const blocked = { ok: false, reason: "under_review", skippedProjects: [project.code] };
    for (const fresh of [false, true]) {
      expect(
        await f.invoke(syncCentralReservations, {
          implementationId: project.id,
          month: "2026-12",
          fresh,
        }),
      ).toMatchObject(blocked);
    }
    expect(
      await f.invoke(syncCentralReservationsYear, { implementationId: project.id, year: 2026 }),
    ).toMatchObject(blocked);
    expect(await f.invoke(importCentralOwners, { mode: "preview" })).toMatchObject({
      created: 0,
      linked: 0,
    });
    expect(mocks.get).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
    expect(
      f.rpc.mock.calls.every(([name]) => ["c1_review_scope", "has_admin_role"].includes(name)),
    ).toBe(true);
  });

  it("não vincula a ficha sem imóvel e não inclui IMP-00007 na contenção", async () => {
    const f = fixture([project(24, null), project(7)]);
    expect(await f.month(24)).toMatchObject({ ok: false, reason: "not_linked" });
    expect(
      await f.invoke(syncUpcomingReservations, { today: "2026-12-15", months: 3 }),
    ).toMatchObject({ eligibleProjects: 0, skippedProjects: [] });
    expect(f.write).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it("ignora a chave global protegida solicitada por outra ficha e mantém as demais", async () => {
    const f = fixture([project(8)]);
    f.state.remote = [remote(300, 108), remote(555, 108)];
    expect(await f.month(8, true)).toMatchObject({
      skippedReservations: 1,
      imported: 1,
      issues: expect.arrayContaining([expect.objectContaining({ kind: "review" })]),
    });
    expect(f.write).toHaveBeenCalledTimes(1);
    expect(f.write).toHaveBeenCalledWith(
      "insert",
      expect.objectContaining({ central_reservation_id: id(555) }),
    );
    expect(mocks.get.mock.calls.some(([path]) => path.includes(id(300)))).toBe(false);
  });

  it.each(["update", "insert", "remove"])(
    "reconsulta o escopo após uma leitura em andamento · %s",
    async (action) => {
      const f = fixture([pilot[0]!]);
      f.state.scope = inactive;
      mocks.get.mockImplementationOnce(async () => {
        f.state.scope = active;
        return page(action === "remove" ? [] : [remote(action === "insert" ? 666 : 300, 123)]);
      });
      expect(await f.month(15, true)).toMatchObject({
        ok: false,
        reason: "under_review",
        removed: 0,
        updated: 0,
        imported: 0,
      });
      expect(f.write).not.toHaveBeenCalled();
    },
  );

  it("não atualiza reserva movida após a leitura nem anuncia sucesso no conflito", async () => {
    const f = fixture([project(8)]);
    f.state.rows = [row(555, 8)];
    mocks.get
      .mockImplementationOnce(async () => page([remote(555, 108)]))
      .mockImplementationOnce(async () => {
        f.state.rows[0]!.implementation_id = id(15);
        return send({});
      });
    expect(await f.month(8)).toMatchObject({ updated: 0, failed: 1 });
    expect(f.write).toHaveBeenCalledWith("update", {
      id: id(455),
      implementation_id: id(8),
      central_reservation_id: id(555),
    });
  });

  it("trata veto do trigger na janela final e mantém a espera pela reconciliação", async () => {
    const f = fixture([pilot[0]!]);
    f.state.scope = inactive;
    f.state.triggerError = true;
    expect(await f.month(15)).toMatchObject({ ok: false, reason: "under_review", removed: 0 });
    f.state.triggerError = false;
    // Mesmo após desligar, a RPC mantém o escopo enquanto a retomada estiver pendente.
    f.state.scope = active;
    expect(await f.month(15)).toMatchObject({ ok: false, reason: "under_review", removed: 0 });
    expect(f.write).toHaveBeenCalledTimes(1);
    expect(f.state.rows).toHaveLength(7);
  });

  it.each(["finance", "operations", "commercial", "viewer", "sem_perfil", "anon"])(
    "nega a importação de proprietários antes do Core · %s",
    async (role) => {
      const f = fixture([project(8)]);
      f.state.role = role;
      await expect(f.invoke(importCentralOwners, { mode: "preview" })).rejects.toThrow(
        "Acesso restrito",
      );
      expect(mocks.get).not.toHaveBeenCalled();
    },
  );

  it("erro de leitura não desativa o bloqueio", async () => {
    const f = fixture([pilot[0]!]);
    f.state.scope = null;
    await expect(f.month(15)).rejects.toThrow("verificar os vínculos");
    expect(mocks.get).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "confirma cancelamento ou ausência operacional por detalhe antes de remover · cancelada %s",
    async (cancelled) => {
      const f = fixture([project(8)]);
      f.state.rows = [row(555, 8)];
      if (cancelled) {
        const record = { ...remote(555, 108), status: "cancelled" };
        mocks.get.mockResolvedValueOnce(page([record])).mockResolvedValueOnce(send(record));
      }
      expect(await f.month(8)).toMatchObject({ removed: 1, pendingReview: 0 });
      expect(mocks.get.mock.calls.at(-1)?.[0]).toBe("/admin/reservations/" + id(555));
      expect(f.write).toHaveBeenCalledWith("remove", expect.objectContaining({ id: id(455) }));
    },
  );
  it.each([
    { ok: false, status: 404, kind: "not_found" },
    { ok: false, status: 503, kind: "unavailable" },
    { ok: false, status: null, kind: "timeout" },
    send(remote(555, 108)),
    send({ ...remote(555, 999), status: "cancelled" }),
    send({ ...remote(556, 108), status: "cancelled" }),
    send({}),
  ])("preserva registro ao receber detalhe inconclusivo %j", async (detail) => {
    const f = fixture([project(8)]);
    f.state.rows = [row(555, 8)];
    mocks.get.mockResolvedValueOnce(page([])).mockResolvedValueOnce(detail);
    expect(await f.month(8, true)).toMatchObject({ removed: 0, pendingReview: 1, preserved: 1 });
    expect(f.write).not.toHaveBeenCalled();
  });
  it("preserva a origem na mudança de mês e atualiza o mesmo ID no destino", async () => {
    const f = fixture([project(8)]);
    f.state.rows = [row(555, 8)];
    f.state.remote = [
      { ...remote(555, 108), checkin_date: "2027-01-01", checkout_date: "2027-01-03" },
    ];
    expect(await f.month(8, true)).toMatchObject({ pendingReview: 1, removed: 0 });
    expect(f.write).not.toHaveBeenCalled();
    expect(
      await f.invoke(syncCentralReservations, { implementationId: id(8), month: "2027-01" }),
    ).toMatchObject({ updated: 1, removed: 0, imported: 0 });
    expect(f.write).toHaveBeenCalledWith("update", expect.objectContaining({ id: id(455) }));
  });
  it.each(["unavailable", "denied", "protected"])(
    "registra a primeira gravação se a segunda perder o escopo · %s",
    async (failure) => {
      const f = fixture([project(8)]);
      f.state.remote = [remote(551, 108), remote(552, 108), remote(553, 108)];
      f.write.mockImplementationOnce(() => {
        if (failure === "denied") f.state.scopeDenied = true;
        if (failure === "unavailable") f.state.scope = null;
        if (failure === "protected")
          f.state.scope = { ...active, implementation_ids: [id(8), id(15)] };
        return { data: { id: id(501) }, error: null };
      });
      const result = await (await scheduled()).json();
      expect(result).toMatchObject({
        imported: 1,
        removed: 0,
        updated: 0,
        scopeFailures: failure === "protected" ? 0 : 1,
        authorizationFailures: failure === "denied" ? 1 : 0,
        readFailures: failure === "unavailable" ? 1 : 0,
        properties: 0,
        projectResults: [{ code: "IMP-00008", outcome: "partial", imported: 1 }],
        partialProjects: ["IMP-00008"],
      });
      expect(f.write).toHaveBeenCalledTimes(1);
    },
  );
});
