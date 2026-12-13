import { createElement, type ButtonHTMLAttributes } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptySyncTotals } from "../../lib/stayo-central/sync-support";
import { SyncUpcomingButton } from "./SyncUpcomingButton";

const complete = { ...emptySyncTotals(), properties: 1, failedProperties: 0 };
type Result = typeof complete;
type Mutation = {
  mutationFn: () => Promise<Result>;
  onSuccess: (result: Result) => void;
  onSettled: () => Promise<unknown>;
};

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  sync: vi.fn(),
  success: vi.fn(),
  invalidate: vi.fn(),
  captureButton: vi.fn(),
  useMutation: vi.fn(),
  mutate: vi.fn(),
  effect: vi.fn(),
}));

// A suíte roda em Node. Detecta também efeitos que a renderização no servidor não executa.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: mocks.effect,
}));
vi.mock("@/lib/auth/session", () => ({ useAuthSession: mocks.auth }));
vi.mock("@/lib/local-date", () => ({ localISODate: () => "2026-12-13" }));
vi.mock("@/lib/stayo-central/sync.functions", () => ({ syncUpcomingReservations: mocks.sync }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-query", () => ({
  useMutation: mocks.useMutation,
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
}));
vi.mock("sonner", () => ({ toast: { success: mocks.success } }));
vi.mock("@/components/ui/button", () => ({
  Button: (props: ButtonHTMLAttributes<HTMLButtonElement>) => {
    mocks.captureButton(props);
    return createElement("button", props);
  },
}));

const render = () => renderToStaticMarkup(createElement(SyncUpcomingButton));
const mutation = () => mocks.useMutation.mock.calls[0]?.[0] as Mutation;

describe("sincronização manual na operação", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockReturnValue({
      status: "authenticated",
      profile: { active: true, role: "admin" },
    });
    mocks.useMutation.mockReturnValue({ mutate: mocks.mutate });
  });

  it.each(["super_admin", "admin", "finance"])("só sincroniza a pedido de %s", async (role) => {
    mocks.auth.mockReturnValue({ status: "authenticated", profile: { role, active: true } });
    expect(render()).toContain("Puxar próximas reservas");
    expect(mocks.effect).not.toHaveBeenCalled();
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
    mocks.captureButton.mock.calls[0]?.[0].onClick();
    expect(mocks.mutate).toHaveBeenCalledOnce();
    await mutation().mutationFn();
    expect(mocks.sync).toHaveBeenCalledWith({ data: { today: "2026-12-13", months: 3 } });
  });

  it.each([
    { status: "authenticated", profile: { role: "operations", active: true } },
    { status: "authenticated", profile: { role: "admin", active: false } },
    { status: "authenticated", profile: null },
    { status: "loading", profile: null },
    { status: "not_required", profile: null },
  ])("omite ação sem perfil autorizado %#", (auth) => {
    mocks.auth.mockReturnValue(auth);
    expect(render()).toBe("");
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it.each([
    { failed: 1 },
    { failedProperties: 1 },
    { kept: 1 },
    { preserved: 1 },
    { properties: 0 },
  ])("não anuncia sucesso com pendências %#", (partial) => {
    const data = { ...complete, ...partial };
    mocks.useMutation.mockReturnValue({ data });
    expect(render()).toContain('role="status"');
    mutation().onSuccess(data);
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("mantém erro visível sem mostrar detalhes externos", () => {
    mocks.useMutation.mockReturnValue({ isError: true, error: new Error("interno") });
    const html = render();
    expect(html).toContain("tente novamente");
    expect(html).not.toContain("interno");
  });

  it("atualiza operação e repasses após a tentativa", async () => {
    render();
    mutation().onSuccess(complete);
    expect(mocks.success).toHaveBeenCalledOnce();
    await mutation().onSettled();
    for (const key of [
      "op-cleaning",
      "op-tasks",
      "op-movements",
      "reservation-preparation",
      "payout",
      "payout-annual",
      "payout-consolidated",
    ]) {
      expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: [key] });
    }
  });
});
