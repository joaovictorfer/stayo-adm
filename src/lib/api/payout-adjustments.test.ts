import { beforeEach, describe, expect, it, vi } from "vitest";
import { adjustPayoutAmounts } from "./payout-adjustments";

const db = vi.hoisted(() => ({ get: vi.fn(), rpc: vi.fn() }));
vi.mock("./supabase-client", () => ({ getSupabaseBrowserClient: db.get }));

const reservation = "reserva-simulada";
const amounts = { gross: 120000, cleaning: 25000, platform_fee: 0 };
const reason = "Conferência de extrato fictício";

beforeEach(() => {
  vi.clearAllMocks();
  db.get.mockReturnValue(db);
  db.rpc.mockResolvedValue({ data: { changed: 1 }, error: null });
});

describe("dupla digitação dos valores de repasse", () => {
  it.each([
    ["a própria entrada usada como confirmação", amounts],
    ["confirmação vazia", {}],
    ["confirmação parcial", { gross: amounts.gross, cleaning: amounts.cleaning }],
    ["diferença de um centavo", { ...amounts, gross: amounts.gross + 1 }],
    ["campo adicional", { ...amounts, owner_direct: 0 }],
  ] as const)("bloqueia %s antes da RPC", async (_, confirmation) => {
    await expect(adjustPayoutAmounts(reservation, amounts, confirmation, reason)).rejects.toThrow(
      /duas etapas/,
    );
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("envia as duas entradas independentes à RPC e preserva o zero confirmado", async () => {
    const confirmation = { platform_fee: 0, gross: 120000, cleaning: 25000 };
    await expect(adjustPayoutAmounts(reservation, amounts, confirmation, reason)).resolves.toEqual({
      changed: 1,
    });
    expect(db.rpc).toHaveBeenCalledTimes(1);
    expect(db.rpc).toHaveBeenCalledWith("admin_adjust_payout_amounts", {
      _reservation_id: reservation,
      _amounts: amounts,
      _confirm_amounts: confirmation,
      _reason: reason,
    });
    const payload = db.rpc.mock.calls[0]?.[1];
    expect(payload._amounts).toBe(amounts);
    expect(payload._confirm_amounts).toBe(confirmation);
  });

  it("também exige a confirmação do repasse direto quando presente", async () => {
    const automatic = { ...amounts, owner_direct: 70000 };
    await expect(adjustPayoutAmounts(reservation, automatic, amounts, reason)).rejects.toThrow(
      /duas etapas/,
    );
    expect(db.rpc).not.toHaveBeenCalled();
    await adjustPayoutAmounts(reservation, automatic, { ...automatic }, reason);
    expect(db.rpc).toHaveBeenCalledOnce();
  });

  it("não anuncia sucesso com resposta incompleta", async () => {
    db.rpc.mockResolvedValueOnce({ data: {}, error: null });
    await expect(adjustPayoutAmounts(reservation, amounts, { ...amounts }, reason)).rejects.toThrow(
      /histórico/,
    );
  });
});
