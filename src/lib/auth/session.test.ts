import { beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({
  effect: undefined as undefined | (() => void | (() => void)),
  listener: undefined as undefined | ((event: string, session: unknown) => void),
  getSession: vi.fn(),
  rpc: vi.fn(),
  signUp: vi.fn(),
  getProfile: vi.fn(),
  setState: vi.fn(),
  clear: vi.fn(),
  cancelQueries: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: () => [{}, harness.setState],
  useEffect: (effect: () => void | (() => void)) => {
    harness.effect = effect;
  },
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ clear: harness.clear, cancelQueries: harness.cancelQueries }),
}));
vi.mock("../api/supabase-client", () => ({
  isSupabaseConfigured: () => true,
  getSupabaseBrowserClient: () => ({
    rpc: harness.rpc,
    auth: {
      getSession: harness.getSession,
      signUp: harness.signUp,
      onAuthStateChange: (listener: typeof harness.listener) => {
        harness.listener = listener;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: harness.getProfile }) }) }),
  }),
}));
import { AuthSessionProvider, canBootstrapAdmin, signUp } from "./session";

const session = { access_token: "test-token", user: { id: "test-user" } };
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe("shared session loading", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    harness.getSession.mockResolvedValue({ data: { session } });
    harness.getProfile.mockResolvedValue({
      data: { id: "test-user", full_name: "Test", role: "viewer", active: true },
    });
  });
  it("reads the profile once when initial session and auth notification overlap", async () => {
    AuthSessionProvider({ children: null });
    const cleanup = harness.effect?.();
    harness.listener?.("INITIAL_SESSION", session);
    await flush();
    expect(harness.getProfile).toHaveBeenCalledTimes(1);
    expect(harness.setState).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "authenticated" }),
    );
    if (typeof cleanup === "function") cleanup();
  });
  it("clears cached reads on sign-out and ignores a late profile response", async () => {
    let resolveProfile: ((value: unknown) => void) | undefined;
    harness.getProfile.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveProfile = resolve;
        }),
    );
    AuthSessionProvider({ children: null });
    const cleanup = harness.effect?.();
    await flush();
    harness.listener?.("SIGNED_OUT", null);
    await flush();
    resolveProfile?.({ data: null });
    await flush();
    expect(harness.cancelQueries).toHaveBeenCalledTimes(1);
    expect(harness.clear).toHaveBeenCalledTimes(1);
    expect(harness.setState).toHaveBeenLastCalledWith({
      status: "unauthenticated",
      session: null,
      profile: null,
    });
    if (typeof cleanup === "function") cleanup();
  });
});
describe("acesso administrativo", () => {
  const profile = { id: "test-user", full_name: "Teste", role: "viewer", active: true };
  beforeEach(() => {
    vi.clearAllMocks();
    harness.getSession.mockResolvedValue({ data: { session } });
    harness.getProfile.mockResolvedValue({ data: profile });
  });
  it.each([
    ["missing_profile", null],
    ["missing_profile", { ...profile, role: "desconhecido" }],
    ["inactive", { ...profile, active: false }],
    ["error", { ...profile, id: "outro" }],
    ["error", { ...profile, active: "true" }],
  ] as const)("não entrega perfil sem permissão confirmada (%s)", async (status, data) => {
    harness.getProfile.mockResolvedValue({ data });
    AuthSessionProvider({ children: null });
    harness.effect?.();
    await flush();
    expect(harness.setState).toHaveBeenLastCalledWith({ status, session, profile: null });
  });
  it("distingue uma falha ao ler o perfil de uma conta sem vínculo", async () => {
    harness.getProfile.mockResolvedValue({ error: new Error("simulação") });
    AuthSessionProvider({ children: null });
    harness.effect?.();
    await flush();
    expect(harness.setState).toHaveBeenLastCalledWith({ status: "error", session, profile: null });
  });
  it("uma falha de sessão não se torna acesso anônimo", async () => {
    harness.getSession.mockResolvedValue({ data: { session: null }, error: new Error("falha") });
    AuthSessionProvider({ children: null });
    harness.effect?.();
    await flush();
    expect(harness.getProfile).not.toHaveBeenCalled();
    expect(harness.setState).toHaveBeenLastCalledWith({
      status: "error",
      session: null,
      profile: null,
    });
  });
  it("descarta leitura inicial tardia depois de encerrar a sessão", async () => {
    let resolveSession: ((response: unknown) => void) | undefined;
    harness.getSession.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSession = resolve;
        }),
    );
    AuthSessionProvider({ children: null });
    harness.effect?.();
    harness.listener?.("SIGNED_OUT", null);
    await flush();
    resolveSession?.({ data: { session } });
    await flush();
    expect(harness.getProfile).not.toHaveBeenCalled();
    expect(harness.setState).toHaveBeenLastCalledWith({
      status: "unauthenticated",
      session: null,
      profile: null,
    });
  });
  it("limpa a cache quando o papel é atualizado na mesma conta", async () => {
    AuthSessionProvider({ children: null });
    harness.effect?.();
    await flush();
    harness.getProfile.mockResolvedValue({ data: { ...profile, active: false } });
    harness.listener?.("TOKEN_REFRESHED", { ...session, access_token: "novo" });
    await flush();
    expect(harness.clear).toHaveBeenCalledTimes(1);
    expect(harness.setState).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "inactive", profile: null }),
    );
  });
  it.each([
    [true, null, true],
    [false, null, false],
    [null, null, false],
    ["true", null, false],
    [true, "indisponível", false],
  ])(
    "exige resposta positiva do servidor antes da criação inicial",
    async (data, error, expected) => {
      harness.rpc.mockResolvedValue({ data, error });
      expect(await canBootstrapAdmin()).toBe(expected);
      expect(harness.rpc).toHaveBeenCalledWith("admin_profiles_is_empty");
    },
  );
  it("confere novamente a disponibilidade ao enviar", async () => {
    harness.rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: false });
    expect(await canBootstrapAdmin()).toBe(true);
    await expect(signUp("teste@example.invalid", "exemplo", "Equipe")).rejects.toThrow();
    expect(harness.signUp).not.toHaveBeenCalled();
  });
});
