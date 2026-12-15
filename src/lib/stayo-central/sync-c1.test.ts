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
  operational_status: "operacao",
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
});
const send = (data: unknown) => ({ ok: true, data: { data } });
const page = (items: unknown[]) => send({ items, page: { has_more: false } });

function fixture(projects: Project[]) {
  const state = {
    scope: active as ReviewScope | null,
    role: "admin",
    rows: Array.from({ length: 7 }, (_, n) => row(300 + n, n < 3 ? 15 : 23)),
    owners: [] as { id: string; full_name: string; properties: { property_id: string }[] }[],
    remote: [] as ReturnType<typeof remote>[],
    triggerError: false,
  };
  const saveOwner = vi.fn(() => ({ data: { created: true, linked: true }, error: null }));
  const rpc = vi.fn(async (name: string, args: { roles: string[] }) => {
    if (name === "has_admin_role") return { data: args.roles.includes(state.role), error: null };
    if (name === "c1_review_scope") return { data: structuredClone(state.scope), error: null };
    if (name === "c1_import_owner") return saveOwner();
    throw new Error("RPC inesperada");
  });
  // Apenas registra a mutação solicitada. O ensaio de triggers reais é separado.
  const write = vi.fn((action: string, keys: Record<string, string>) => {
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
          not: async () => ({ data: linked }),
          eq: (key: keyof Project, value: string) => ({
            not: async () => ({ data: linked.filter((p) => p[key] === value) }),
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
        select: () => ({ eq: () => ({ limit: async () => ({ data: [] }) }) }),
      };
    if (table !== "payout_reservations") throw new Error("Tabela inesperada");
    return {
      select: () => ({
        eq: (_key: string, impl: string) => ({
          limit: async () => ({
            data: structuredClone(state.rows.filter((r) => r.implementation_id === impl)),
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
      if (path === "/admin/owners") return page(state.owners);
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
      throw new Error("Consulta inesperada");
    },
  );
  const invoke = (fn: unknown, data = {}) =>
    (fn as (args: unknown) => Promise<unknown>)({ context: { supabase, userId: id(700) }, data });
  const month = (n: number, fresh = false) =>
    invoke(syncCentralReservations, { implementationId: id(n), month: "2026-12", fresh });
  return { state, saveOwner, write, rpc, invoke, month };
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
    const others = [project(7), ...Array.from({ length: 18 }, (_, n) => project(31 + n))];
    const f = fixture([
      ...pilot,
      project(24, null),
      ...others,
      { ...project(99), operational_status: "implantacao" },
    ]);
    const before = structuredClone(f.state.rows);
    f.state.remote = [remote(501, 107), remote(502, 115)];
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
    expect((await post({ request: request("rejeitar") })).status).toBe(401);
    expect(f.rpc).not.toHaveBeenCalled();

    const expected = {
      properties: 19,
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
    expect(f.write.mock.calls.every(([, keys]) => keys["implementation_id"] === id(7))).toBe(true);
    expect(f.state.rows).toEqual(before);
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
    expect(await f.invoke(importCentralOwners)).toMatchObject({ created: 0, linked: 0 });
    expect(mocks.get).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
    expect(f.saveOwner).not.toHaveBeenCalled();
  });

  it("não vincula a ficha sem imóvel e não inclui IMP-00007 na contenção", async () => {
    const f = fixture([project(24, null), project(7)]);
    expect(await f.month(24)).toMatchObject({ ok: false, reason: "not_linked" });
    expect(await f.month(7)).toMatchObject({ ok: true, skippedProjects: [] });
    expect(f.write).not.toHaveBeenCalled();
  });

  it("ignora a chave global protegida solicitada por outra ficha e mantém as demais", async () => {
    const f = fixture([project(7)]);
    f.state.remote = [remote(300, 107), remote(555, 107)];
    expect(await f.month(7, true)).toMatchObject({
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
    const f = fixture([project(7)]);
    f.state.rows = [row(555, 7)];
    mocks.get
      .mockImplementationOnce(async () => page([remote(555, 107)]))
      .mockImplementationOnce(async () => {
        f.state.rows[0]!.implementation_id = id(15);
        return send({});
      });
    expect(await f.month(7)).toMatchObject({ updated: 0, failed: 1 });
    expect(f.write).toHaveBeenCalledWith("update", {
      id: id(455),
      implementation_id: id(7),
      central_reservation_id: id(555),
    });
  });

  it("trata veto do trigger na janela final e permite retomada após reversão", async () => {
    const f = fixture([pilot[0]!]);
    f.state.scope = inactive;
    f.state.triggerError = true;
    expect(await f.month(15)).toMatchObject({ ok: false, reason: "under_review", removed: 0 });
    f.state.triggerError = false;
    expect(await f.month(15)).toMatchObject({ ok: true, removed: 3 });
  });

  it("o lote global de proprietários não grava nem cria órfãos nas fichas em revisão", async () => {
    const f = fixture([...pilot, project(7), project(24, null)]);
    f.state.owners = [
      {
        id: id(830),
        full_name: "Pessoa de teste",
        properties: [{ property_id: id(115) }, { property_id: id(123) }, { property_id: id(107) }],
      },
    ];
    expect(await f.invoke(importCentralOwners)).toMatchObject({
      linkedProperties: 3,
      skippedProjects: ["IMP-00015", "IMP-00023"],
      created: 1,
      linked: 1,
    });
    expect(f.saveOwner).toHaveBeenCalledOnce();
    expect(f.rpc).toHaveBeenCalledWith(
      "c1_import_owner",
      expect.objectContaining({ p_implementation_id: id(7), p_core_property_id: id(107) }),
    );
  });

  it("separa titular ausente, múltiplo e divergente, sem travar a ficha seguinte", async () => {
    const f = fixture([
      project(1),
      project(2),
      { ...project(3), core_owner_id: id(831) },
      project(4),
    ]);
    f.state.owners = [
      {
        id: id(830),
        full_name: "A",
        properties: [102, 103, 104].map((n) => ({ property_id: id(n) })),
      },
      { id: id(831), full_name: "B", properties: [102, 115].map((n) => ({ property_id: id(n) })) },
    ];
    expect(await f.invoke(importCentralOwners)).toMatchObject({
      unresolvedOwners: ["IMP-00001", "IMP-00002", "IMP-00003"],
      skippedProjects: [],
      linked: 1,
    });
    expect(f.saveOwner).toHaveBeenCalledOnce();
    expect(f.rpc).toHaveBeenCalledWith(
      "c1_import_owner",
      expect.objectContaining({ p_implementation_id: id(4) }),
    );
  });

  it("a ativação durante a leitura de proprietários impede o comando de associação", async () => {
    const f = fixture([pilot[0]!]);
    f.state.scope = inactive;
    mocks.get.mockImplementationOnce(async () => {
      f.state.scope = active;
      return page([
        { id: id(830), full_name: "Pessoa de teste", properties: [{ property_id: id(123) }] },
      ]);
    });
    expect(await f.invoke(importCentralOwners)).toMatchObject({
      skippedProjects: ["IMP-00015"],
      created: 0,
      linked: 0,
    });
    expect(f.saveOwner).not.toHaveBeenCalled();
  });

  it.each(["finance", "operations", "commercial", "viewer", "sem_perfil", "anon"])(
    "nega a importação de proprietários antes do Core · %s",
    async (role) => {
      const f = fixture([project(7)]);
      f.state.role = role;
      await expect(f.invoke(importCentralOwners)).rejects.toThrow("Acesso restrito");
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
});
