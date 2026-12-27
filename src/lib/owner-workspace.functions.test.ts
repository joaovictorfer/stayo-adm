import { describe, expect, it, vi } from "vitest";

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
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

import { prepareOwnerWorkspace, publishOwnerWorkspace } from "./owner-workspace.functions";
import { ownerMonthProjection } from "./owner-workspace";

const actions = [prepareOwnerWorkspace, publishOwnerWorkspace] as unknown as ((
  args: unknown,
) => Promise<unknown>)[];
const project = {
  implementationId: "project",
  snapshot: { implementationId: "project", months: [] },
};

describe("permissão para conferir os repasses do proprietário", () => {
  it.each(["operations", "sem-papel", "erro"])(
    "bloqueia o perfil %s nas duas ações",
    async (role) => {
      const rpc = vi.fn(async (name: string, args: { roles: string[] }) => {
        if (name !== "has_admin_role") throw new Error("Tentativa de publicação");
        return role === "erro"
          ? { data: true, error: { message: "Falha na consulta" } }
          : { data: args.roles.includes(role), error: null };
      });
      const from = vi.fn();
      for (const action of actions) {
        await expect(
          action({ data: project, context: { supabase: { rpc, from } } }),
        ).rejects.toThrow("perfil com acesso aos repasses");
      }
      expect(from).not.toHaveBeenCalled();
      expect(rpc).toHaveBeenCalledTimes(2);
      expect(rpc).toHaveBeenCalledWith("has_admin_role", {
        roles: ["super_admin", "admin", "finance"],
      });
    },
  );

  it("preserva a publicação simulada para o Financeiro", async () => {
    const rpc = vi.fn(async (name: string, args: { roles: string[] }) => {
      if (name === "has_admin_role") return { data: args.roles.includes("finance"), error: null };
      if (name === "admin_publish_owner_workspace") return { data: "simulado", error: null };
      throw new Error("RPC inesperada");
    });
    await expect(
      actions[1]!({ data: project, context: { supabase: { rpc } } }),
    ).resolves.toMatchObject({
      id: "simulado",
    });
  });

  it("desvincula o relatório do identificador de consulta de documentos", async () => {
    const rpc = vi.fn(async (name: string, args: { p_snapshot?: unknown }) => {
      if (name === "has_admin_role") return { data: true, error: null };
      expect(JSON.stringify(args.p_snapshot)).not.toMatch(/original|sintético|•••/);
      return { data: "simulado", error: null };
    });
    await actions[1]!({
      data: {
        snapshot: {
          implementationId: "project",
          months: [
            {
              reservations: [{ id: "original", guestName: "Titular sintético", cpfMasked: "•••" }],
            },
          ],
        },
      },
      context: { supabase: { rpc } },
    });
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it("não apresenta saldo final com uma reserva em revisão de competência", () => {
    const row = {
      id: "test",
      reservation_code: "TEST",
      guest_name: "Titular sintético",
      guest_cpf: null,
      payout_flow: "stayo" as const,
      channel: "direta",
      checkin_date: "2026-10-01",
      checkout_date: "2026-10-04",
      gross_cents: 100000,
      platform_fee_cents: 0,
      cleaning_cents: 0,
      owner_direct_cents: 0,
      missing_amounts: ["inconsistent"],
      notes: "Anotação interna",
    };
    const month = ownerMonthProjection("2026-10", 25, [row], [], []);
    expect(month).toMatchObject({ balance: null, closingAmount: null });
    expect(month.reservations[0]).not.toHaveProperty("notes");
  });
});
