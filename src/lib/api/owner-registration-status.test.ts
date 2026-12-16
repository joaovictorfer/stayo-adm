import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ownerRegistrationStatusQuery, registrationState } from "./owner-registration-status";
import { PortfolioAccessError } from "./portfolio";

const db = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  order: vi.fn(),
  in: vi.fn(),
  range: vi.fn(),
  connected: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: db }));
vi.mock("./supabase-client", () => ({
  isSupabaseConfigured: db.connected,
  isLocalAdminSandbox: () => false,
}));
vi.mock("./local-store", () => ({ read: vi.fn() }));
vi.mock("./admin-client", () => ({ OWNER_ONBOARDING_SUBMISSIONS_KEY: "test" }));
vi.mock("./queries", () => ({ coreApi: {} }));

const received = "2026-12-01T05:00:00Z";
const project = (id: string, profile: { submitted_at: string | null } | null) => ({
  id,
  code: "IMP-" + id,
  status: "ativo",
  nickname: null,
  condominium_name: null,
  unit: null,
  owner_id: null,
  owner_records: null,
  owner_onboarding_profiles: profile,
});
const page = (data: unknown[]) => ({ data, count: data.length, error: null });
const fetchStatus = () => new QueryClient().fetchQuery(ownerRegistrationStatusQuery());

beforeEach(() => {
  vi.resetAllMocks();
  db.connected.mockReturnValue(true);
  db.rpc.mockResolvedValue({ data: true, error: null });
  for (const fn of [db.from, db.select, db.in, db.order]) fn.mockReturnValue(db);
});

describe("Situação do cadastro por imóvel", () => {
  it("prioriza o perfil atual e consulta no legado só os IDs sem perfil, sem expor documentos ou contas", async () => {
    db.range
      .mockResolvedValueOnce(
        page([
          project("a", { submitted_at: null }),
          project("b", { submitted_at: received }),
          project("c", null),
          project("d", null),
        ]),
      )
      .mockResolvedValueOnce(page([{ id: "c", submitted_at: received }]));
    const rows = await fetchStatus();
    expect(rows.map(registrationState)).toEqual([
      "preenchimento",
      "recebidos",
      "recebidos",
      "aguardando",
    ]);
    expect(db.in).toHaveBeenCalledWith("implementation_id", ["c", "d"]);
    expect(db.from.mock.calls).toEqual([
      ["implementation_projects"],
      ["owner_onboarding_submissions"],
    ]);
    expect(db.select.mock.calls).toEqual([
      [
        "id,code,nickname,condominium_name,unit,status,owner_id,owner_records(name),owner_onboarding_profiles(submitted_at)",
        { count: "exact" },
      ],
      ["id:implementation_id,submitted_at", { count: "exact" }],
    ]);
    expect(ownerRegistrationStatusQuery().refetchInterval).toBeUndefined();
  });

  it("não faz uma leitura por imóvel nem consulta legado sem necessidade", async () => {
    db.range.mockResolvedValueOnce(
      page(Array.from({ length: 140 }, (_, i) => project(String(i), { submitted_at: null }))),
    );
    await expect(fetchStatus()).resolves.toHaveLength(140);
    expect(db.from).toHaveBeenCalledTimes(1);
  });

  it("não mistura cadastros encerrados com a fila de espera", () => {
    expect(registrationState({ status: "cancelado", submittedAt: undefined })).toBe("encerrados");
    expect(registrationState({ status: "nao_convertido", submittedAt: received })).toBe(
      "encerrados",
    );
  });

  it("não busca dados sem conexão e papel confirmado", async () => {
    db.connected.mockReturnValueOnce(false);
    await expect(fetchStatus()).rejects.toThrow(/desconectado/);
    db.rpc.mockResolvedValueOnce({ data: false, error: null });
    await expect(fetchStatus()).rejects.toBeInstanceOf(PortfolioAccessError);
    expect(db.rpc).toHaveBeenCalledWith("has_admin_role", {
      roles: ["super_admin", "admin", "commercial"],
    });
    expect(db.from).not.toHaveBeenCalled();
  });

  it("não apresenta falha ou resposta de outra implantação como cadastro aguardando", async () => {
    db.range
      .mockResolvedValueOnce(page([project("a", null)]))
      .mockResolvedValueOnce({ data: null, count: null, error: new Error("Falha") });
    await expect(fetchStatus()).rejects.toThrow("Falha");
    db.range
      .mockResolvedValueOnce(page([project("a", null)]))
      .mockResolvedValueOnce(page([{ id: "b", submitted_at: received }]));
    await expect(fetchStatus()).rejects.toThrow("Envio inválido.");
  });
});
