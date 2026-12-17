import { expect, it, vi } from "vitest";
import { checkOwnerPortalEntry } from "./owner-portal-entry.functions";
import { ownerPortalCode } from "./owner-portal-code";

const setup = vi.hoisted(() => ({ method: "", guards: [] as unknown[], auth: {} }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: setup.auth }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: ({ method }: { method: string }) => {
    setup.method = method;
    return {
      middleware(guards: unknown[]) {
        setup.guards = guards;
        return this;
      },
      validator(schema: { parse: (value: unknown) => unknown }) {
        return {
          handler:
            (fn: (args: unknown) => Promise<unknown>) =>
            async ({ data, context }: { data: unknown; context: unknown }) =>
              fn({ data: schema.parse(data), context }),
        };
      },
    };
  },
}));

const invoke = checkOwnerPortalEntry as unknown as (args: unknown) => Promise<unknown>;
const userId = "c5d71d62-07d2-4e4c-a405-30d1f84b30fa";
const owner = "8ea82fb9-db15-412b-9db5-3eee9dc65d05";
const other = "b0d1befa-487a-436a-b394-6a6fac5f3aa5";
const record = { id: owner, lifecycle_status: "prospect" };
const row = { id: userId, owner_id: owner, role: "titular", owner_records: record };

function session(data: unknown, error: unknown = null) {
  const maybeSingle = vi.fn().mockResolvedValue({ data, error });
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return { context: { userId, supabase: { from } }, from, select, eq, maybeSingle };
}

it("exige POST, a autenticação do servidor e apenas o código", async () => {
  expect(setup.method).toBe("POST");
  expect(setup.guards).toEqual([setup.auth]);
  const { context, from } = session(row);
  const code = await ownerPortalCode(owner);
  for (const data of [{ code, owner_id: owner }, { code, userId }, { code: 1 }, {}]) {
    await expect(invoke({ context, data })).rejects.toThrow();
  }
  expect(from).not.toHaveBeenCalled();
});

it("recusa sessão sem identidade válida e código malformado antes de consultar", async () => {
  const { context, from } = session(row);
  for (const userId of [null, undefined, "", "visitante", "00000000-0000-0000-0000-000000000000"]) {
    await expect(
      invoke({ context: { ...context, userId }, data: { code: await ownerPortalCode(owner) } }),
    ).resolves.toEqual({ status: "denied" });
  }
  for (const code of ["", "H8TRFE6", "H8TRFE6/H8TRFE6!", "IIIIIIIIIIIIIIII"]) {
    await expect(invoke({ context, data: { code } })).resolves.toEqual({ status: "denied" });
  }
  expect(from).not.toHaveBeenCalled();
});

it.each(["titular", "coproprietario", "representante_legal"])(
  "confere somente o próprio endereço para %s mesmo antes de cadastrar imóveis",
  async (role) => {
    for (const lifecycle_status of ["prospect", "ativo"]) {
      const { context, from, select, eq } = session({
        ...row,
        role,
        owner_records: { ...record, lifecycle_status },
      });
      const data = { code: await ownerPortalCode(owner) };
      await expect(invoke({ context, data })).resolves.toEqual({ status: "ok" });
      expect(from).toHaveBeenCalledExactlyOnceWith("owner_portal_accounts");
      expect(select).toHaveBeenCalledExactlyOnceWith(
        "id,owner_id,role,owner_records!inner(id,lifecycle_status)",
      );
      expect(eq).toHaveBeenCalledExactlyOnceWith("id", userId);
    }
  },
);

it("nega da mesma forma um endereço alheio, vínculo ausente ou cadastro inválido", async () => {
  const data = { code: await ownerPortalCode(owner) };
  for (const account of [
    null,
    { ...row, id: other },
    { ...row, owner_id: other, owner_records: { ...record, id: other } },
    { ...row, owner_id: null },
    { ...row, role: null },
    { ...row, role: "super_admin" },
    { ...row, owner_records: null },
    { ...row, owner_records: [record] },
    { ...row, owner_records: { ...record, id: other } },
    { ...row, owner_records: { ...record, lifecycle_status: "inativo" } },
    { ...row, owner_records: { ...record, lifecycle_status: "desconhecido" } },
  ]) {
    await expect(invoke({ context: session(account).context, data })).resolves.toEqual({
      status: "denied",
    });
  }
});

it("não reaproveita uma autorização após remoção do vínculo", async () => {
  const { context, maybeSingle } = session(row);
  const data = { code: await ownerPortalCode(owner) };
  await expect(invoke({ context, data })).resolves.toEqual({ status: "ok" });
  maybeSingle.mockResolvedValueOnce({ data: null, error: null });
  await expect(invoke({ context, data })).resolves.toEqual({ status: "denied" });
});

it("isola falhas de leitura sem devolver o erro, o cadastro ou o código", async () => {
  const { context, maybeSingle } = session(row, { message: "detalhes internos" });
  const data = { code: await ownerPortalCode(owner) };
  await expect(invoke({ context, data })).resolves.toEqual({ status: "unavailable" });
  maybeSingle.mockRejectedValueOnce(new Error("detalhes internos"));
  await expect(invoke({ context, data })).resolves.toEqual({ status: "unavailable" });
});
