import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { changeCalendarAccess } from "./management.functions";

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  header: vi.fn(),
  currentUser: vi.fn(),
  role: vi.fn(),
  manage: vi.fn(),
  rpc: vi.fn(),
  middleware: [] as unknown[],
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn(options: { method: string }) {
    return {
      middleware(parts: unknown[]) {
        mocks.middleware.push(options, parts);
        return {
          validator(schema: { parse: (raw: unknown) => unknown }) {
            return {
              handler(fn: (args: unknown) => unknown) {
                return async (data: unknown) =>
                  fn({
                    data: schema.parse(data),
                    context: {
                      userId: actor,
                      supabase: { auth: { getUser: mocks.currentUser }, rpc: mocks.role },
                    },
                  });
              },
            };
          },
        };
      },
    };
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: mocks.request,
  setResponseHeader: mocks.header,
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: "auth" }));
vi.mock("./management.server", () => ({ manageOwnerCalendar: mocks.manage }));
vi.mock("../../integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: mocks.rpc } }));

const invoke = changeCalendarAccess as unknown as (value: unknown) => Promise<unknown>;
const actor = "62227574-a75e-4567-91ee-a3898d1bc8fc";
const subject = "11f9ab84-3ebf-481a-9a98-f64fd9d11b66";
const ownerId = "e1b9833b-313c-4805-af56-d92a3b49a1eb";
const issue = { action: "issue", ownerId, expectedSubject: subject, ttlHours: 720 } as const;
const revoke = { action: "revoke", ownerId } as const;
const origin = "https://admin.example";
const jwt = "fixture.admin.test";
const result = {
  ok: true,
  url: "https://portal.example/portal/proprietario#k=fixture",
  expiresAt: "2030-06-17T00:00:00Z",
};

describe("Gestão do calendário na ficha do proprietário", () => {
  beforeEach(() => {
    vi.stubEnv("OWNER_CALENDAR_ADMIN_ORIGIN", origin);
    mocks.request.mockReturnValue(
      new Request(origin, { method: "POST", headers: { origin, authorization: "Bearer " + jwt } }),
    );
    mocks.currentUser.mockReset().mockResolvedValue({ data: { user: { id: actor } }, error: null });
    mocks.manage.mockReset().mockResolvedValue({ ...result, internal: "privado" });
    mocks.role.mockReset().mockResolvedValue({ data: true });
    mocks.header.mockClear();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("exige autenticação POST, perfil administrativo e usa apenas o ator da sessão", async () => {
    expect(mocks.middleware).toEqual([{ method: "POST" }, ["auth"]]);
    await expect(invoke(issue)).resolves.toEqual({ ...result, action: "issue" });
    expect(mocks.currentUser).toHaveBeenCalledWith(jwt);
    expect(mocks.role).toHaveBeenCalledWith("has_admin_role", { roles: ["super_admin", "admin"] });
    expect(mocks.manage).toHaveBeenCalledWith(actor, issue);
    expect(mocks.header).toHaveBeenCalledWith("Cache-Control", "private, no-store");
    await expect(invoke(revoke)).resolves.toEqual({ ok: true, action: "revoke" });
    expect(mocks.manage).toHaveBeenCalledWith(actor, revoke);
  });

  it.each([1, 2160])("aceita validade limite de %i hora(s)", async (ttlHours) => {
    await expect(invoke({ ...issue, ttlHours })).resolves.toEqual({ ...result, action: "issue" });
  });

  it.each([
    { ...issue, actorId: actor },
    { ...issue, ownerId: "inválido" },
    { ...issue, expectedSubject: undefined },
    { ...issue, expectedSubject: "inválido" },
    { ...issue, ttlHours: 0 },
    { ...issue, ttlHours: 1.25 },
    { ...issue, ttlHours: 2161 },
    { ...issue, ttlHours: "720" },
    { ...revoke, ttlHours: 1 },
    { ...revoke, expectedSubject: subject },
    { ...revoke, token: "fixture" },
    { ...revoke, action: "send" },
  ])("rejeita campos extras, identidade forjada, validade e operação inválidas", async (data) => {
    await expect(invoke(data)).rejects.toThrow();
    expect(mocks.manage).not.toHaveBeenCalled();
  });

  it.each(["", "Basic " + jwt, "Bearer ", "Bearer " + jwt + ", Bearer " + jwt])(
    "exige uma única credencial da sessão corrente",
    async (authorization) => {
      mocks.request.mockReturnValue(
        new Request(origin, { method: "POST", headers: { origin, authorization } }),
      );
      await expect(invoke(issue)).resolves.toEqual({ ok: false, code: "forbidden" });
      expect(mocks.currentUser).not.toHaveBeenCalled();
      expect(mocks.role).not.toHaveBeenCalled();
      expect(mocks.manage).not.toHaveBeenCalled();
    },
  );

  it.each([
    { data: { user: null } },
    { data: { user: { id: ownerId } } },
    { data: { user: { id: actor, is_anonymous: true } } },
    { data: { user: { id: actor } }, error: {} },
  ])("interrompe a gestão se o Auth não confirmar o mesmo usuário", async (response) => {
    mocks.currentUser.mockResolvedValue(response);
    await expect(invoke(issue)).resolves.toEqual({ ok: false, code: "forbidden" });
    await expect(invoke(revoke)).resolves.toEqual({ ok: false, code: "forbidden" });
    expect(mocks.role).not.toHaveBeenCalled();
    expect(mocks.manage).not.toHaveBeenCalled();
  });

  it.each([{ data: false }, { data: null }, { data: true, error: {} }, { data: "true" }])(
    "nega perfil sem confirmação positiva",
    async (role) => {
      mocks.role.mockResolvedValue(role);
      await expect(invoke(revoke)).resolves.toEqual({ ok: false, code: "forbidden" });
      expect(mocks.manage).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["GET", origin, origin],
    ["POST", origin, ""],
    ["POST", origin, "https://portal.example"],
    ["POST", "https://portal.example", "https://portal.example"],
    ["POST", origin, origin + ".evil.example"],
  ])("nega método ou origem divergente", async (method, url, source) => {
    mocks.request.mockReturnValue(
      new Request(url, {
        method,
        headers: { ...(source ? { origin: source } : {}), authorization: "Bearer " + jwt },
      }),
    );
    await expect(invoke(issue)).resolves.toEqual({ ok: false, code: "forbidden" });
    expect(mocks.currentUser).not.toHaveBeenCalled();
    expect(mocks.role).not.toHaveBeenCalled();
    expect(mocks.manage).not.toHaveBeenCalled();
  });

  it("fica desligado quando a origem administrativa não está configurada", async () => {
    vi.stubEnv("OWNER_CALENDAR_ADMIN_ORIGIN", undefined);
    await expect(invoke(issue)).resolves.toEqual({ ok: false, code: "disabled" });
    expect(mocks.manage).not.toHaveBeenCalled();
  });

  it("não retorna URL em caso de falha, nem repete uma emissão ambígua", async () => {
    mocks.manage.mockRejectedValueOnce(new Error(result.url));
    await expect(invoke(issue)).resolves.toEqual({ ok: false, code: "unavailable" });
    expect(mocks.manage).toHaveBeenCalledTimes(1);
    mocks.manage.mockResolvedValueOnce({ ...result, ok: false, code: "scope" });
    await expect(invoke(issue)).resolves.toEqual({ ok: false, code: "scope" });
  });
});

describe("Emissão com transporte e banco isolados", () => {
  const property = "682d1251-d81d-4c2e-99eb-284e5ca101ac";
  const revision = "a".repeat(64);
  const manage = async () =>
    (await vi.importActual<typeof import("./management.server")>("./management.server"))
      .manageOwnerCalendar;
  beforeEach(() => {
    vi.stubEnv("OWNER_CALENDAR_ENABLED", "true");
    vi.stubEnv("OWNER_CALENDAR_ADMIN_ORIGIN", origin);
    vi.stubEnv("OWNER_CALENDAR_ORIGIN", "https://portal.example");
    vi.stubEnv("OWNER_CALENDAR_CORE_TOKEN", ["stk", "0".repeat(16), "x".repeat(43)].join("_"));
    vi.stubEnv(
      "OWNER_CALENDAR_REVIEWED",
      JSON.stringify({
        [subject]: { localOwnerId: ownerId, revision, labels: { [property]: "Imóvel A" } },
      }),
    );
    mocks.rpc.mockReset().mockReturnValue({
      abortSignal: async () => ({
        data: { ok: true, owner_id: ownerId, core_owner_id: subject, expires_at: result.expiresAt },
        error: null,
      }),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: URL, init: RequestInit) =>
        Response.json({
          meta: {
            api_version: "v1",
            complete: true,
            next_cursor: null,
            request_id: new Headers(init.headers).get("x-request-id"),
          },
          data: {
            owner_id: subject,
            access_revision: revision,
            properties: [
              {
                property_id: property,
                link_id: "5419e379-f2b0-4400-a115-28d87006dba3",
                label: "Imóvel A",
                role: "owner",
                valid_from: "2022-01-01",
                valid_until: null,
                calendar_allowed: true,
                finance_review_allowed: false,
                rights_revision: revision,
              },
            ],
          },
        }),
      ),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("entrega o segredo uma vez no fragmento e persiste somente o hash com domínio", async () => {
    const response = await (await manage())(actor, issue);
    if (!response.ok || !response.url) throw new Error("Emissão indisponível.");
    const url = new URL(response.url);
    expect(url.origin + url.pathname + url.search).toBe(
      "https://portal.example/portal/proprietario",
    );
    expect(url.hash).toMatch(/^#k=[a-zA-Z0-9_-]{43}$/);
    const secret = url.hash.slice(3);
    expect(JSON.stringify(mocks.rpc.mock.calls)).not.toContain(secret);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc).toHaveBeenLastCalledWith("owner_calendar_access", {
      p_action: "issue",
      p_args: {
        actor_id: actor,
        owner_id: ownerId,
        core_owner_id: subject,
        property_ids: [property],
        access_revision: revision,
        request_id: expect.any(String),
        ttl_hours: 720,
        token_hash: createHash("sha256")
          .update("owner-access:v1:" + secret)
          .digest("hex"),
      },
    });
  });
  it("nega carteira ainda não revisada antes de gerar ou substituir link", async () => {
    vi.stubEnv("OWNER_CALENDAR_REVIEWED", "{}");
    await expect((await manage())(actor, issue)).resolves.toEqual({ ok: false, code: "scope" });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "owner_calendar_access",
      expect.objectContaining({ p_action: "subject" }),
    );
  });
  it("recusa a configuração antiga sem proprietário local, preservando a revogação", async () => {
    vi.stubEnv(
      "OWNER_CALENDAR_REVIEWED",
      JSON.stringify({ [subject]: { revision, labels: { [property]: "Imóvel A" } } }),
    );
    await expect((await manage())(actor, issue)).resolves.toEqual({ ok: false, code: "disabled" });
    expect(mocks.rpc).not.toHaveBeenCalled();
    await expect((await manage())(actor, revoke)).resolves.toEqual({ ok: true });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("não herda a aprovação de outro proprietário local com o mesmo sujeito oficial", async () => {
    vi.stubEnv(
      "OWNER_CALENDAR_REVIEWED",
      JSON.stringify({
        [subject]: { localOwnerId: actor, revision, labels: { [property]: "Imóvel A" } },
      }),
    );
    await expect((await manage())(actor, issue)).resolves.toEqual({ ok: false, code: "scope" });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("nega ficha cujo titular mudou após o carregamento", async () => {
    await expect((await manage())(actor, { ...issue, expectedSubject: actor })).resolves.toEqual({
      ok: false,
      code: "scope",
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([{ owner_id: actor, core_owner_id: subject }, { owner_id: ownerId }])(
    "nega resolução local incompleta ou de outra ficha",
    async (identity) => {
      mocks.rpc.mockReturnValueOnce({
        abortSignal: async () => ({ data: { ok: true, ...identity }, error: null }),
      });
      await expect((await manage())(actor, issue)).resolves.toEqual({ ok: false, code: "scope" });
      expect(mocks.rpc).toHaveBeenCalledTimes(1);
      expect(fetch).not.toHaveBeenCalled();
    },
  );
  it("permite revogar mesmo com a emissão desligada e sem consultar o Core", async () => {
    vi.stubEnv("OWNER_CALENDAR_ENABLED", "false");
    await expect((await manage())(actor, issue)).resolves.toEqual({ ok: false, code: "disabled" });
    await expect((await manage())(actor, revoke)).resolves.toEqual({ ok: true });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "owner_calendar_access",
      expect.objectContaining({ p_action: "revoke" }),
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});
