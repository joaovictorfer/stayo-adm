import { beforeEach, expect, it, vi } from "vitest";
import { manageOwnerLink } from "./manage.functions";

const gate = vi.hoisted(() => ({
  method: "",
  guard: {},
  middleware: [] as unknown[],
  service: {},
  manage: vi.fn(),
  header: vi.fn(),
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: gate.guard }));
vi.mock("@tanstack/react-start/server", () => ({ setResponseHeader: gate.header }));
vi.mock("../../integrations/supabase/client.server", () => ({ supabaseAdmin: gate.service }));
vi.mock("./link.server", () => ({ manage: gate.manage }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: ({ method }: { method: string }) => {
    gate.method = method;
    return {
      middleware(guards: unknown[]) {
        gate.middleware = guards;
        return this;
      },
      validator(schema: { parse: (input: unknown) => unknown }) {
        return {
          handler:
            (fn: (args: unknown) => Promise<unknown>) =>
            async ({ data, context }: { data: unknown; context: unknown }) =>
              fn({ context, data: schema.parse(data) }),
        };
      },
    };
  },
}));

const actor = "95c1162f-9b13-41e4-b83e-b43d319770a9";
const ownerId = "d52b7b38-948f-481d-97e6-90092a86bc84";
const actions = ["status", "issue", "revoke"] as const;
const run = manageOwnerLink as unknown as (input: unknown) => Promise<unknown>;
const admin = { id: actor, role: "admin", active: true };
const data = { ownerId, action: "status" };
type Profile = { id: string; role: string; active: boolean };
function session(
  profile: Profile | null = admin,
  target: { id: string } | null = { id: ownerId },
  failTable = "",
) {
  const from = vi.fn((table: string) => ({
    select(columns: string) {
      const isProfile = table === "admin_profiles";
      expect(table).toBe(isProfile ? "admin_profiles" : "owner_records");
      expect(columns).toBe(isProfile ? "id,role,active" : "id");
      return {
        eq(field: string, value: string) {
          expect(field).toBe("id");
          expect(value).toBe(isProfile ? actor : ownerId);
          return {
            maybeSingle: async () => ({
              data: isProfile ? profile : target,
              error: table === failTable ? { message: "informação interna" } : null,
            }),
          };
        },
      };
    },
  }));
  return { context: { supabase: { from }, userId: actor }, from };
}

beforeEach(() => {
  vi.resetAllMocks();
  gate.manage.mockResolvedValue({ status: "empty" });
});

it("exige POST com sessão e só aceita o cadastro e um comando reconhecido", async () => {
  expect(gate.method).toBe("POST");
  expect(gate.middleware).toEqual([gate.guard]);
  const { context, from } = session();
  for (const input of [
    {},
    { ...data, action: "import" },
    { ...data, ownerId: "externo" },
    { ...data, role: "super_admin" },
    { ...data, actorId: actor },
    { ...data, secret: "a".repeat(64) },
  ])
    await expect(run({ context, data: input })).rejects.toThrow();
  expect(from).not.toHaveBeenCalled();
  expect(gate.manage).not.toHaveBeenCalled();
});

it.each(["super_admin", "admin", "commercial"])(
  "confere perfil %s e visibilidade pela RLS antes do serviço",
  async (role) => {
    const { context, from } = session({ ...admin, role });
    for (const action of actions) {
      const result = await run({ context, data: { ownerId, action } });
      expect(result).toEqual({ status: "empty" });
      expect(gate.manage).toHaveBeenLastCalledWith(
        gate.service,
        ownerId,
        actor,
        action,
        role === "commercial",
      );
      expect(gate.header).toHaveBeenLastCalledWith("Cache-Control", "private, no-store");
    }
    expect(from.mock.calls.flat()).toEqual(
      actions.flatMap(() => ["admin_profiles", "owner_records"]),
    );
    expect(gate.manage).toHaveBeenCalledTimes(actions.length);
  },
);

it.each(["operations", "viewer", "finance", "proprietario", "anon", "desconhecido"])(
  "recusa %s sem consultar a ficha",
  async (role) => {
    const { context, from } = session({ ...admin, role });
    for (const action of actions)
      expect(await run({ context, data: { ownerId, action } })).toEqual({ status: "denied" });
    expect(from).not.toHaveBeenCalledWith("owner_records");
    expect(gate.manage).not.toHaveBeenCalled();
  },
);

it("recusa perfil ausente, inativo, de outra conta ou consulta sem visibilidade do titular", async () => {
  for (const { context } of [
    session(null),
    session({ ...admin, active: false }),
    session({ ...admin, id: ownerId }),
    session(admin, null),
    session(admin, { id: actor }),
  ])
    for (const action of actions)
      expect(await run({ context, data: { ownerId, action } })).toEqual({ status: "denied" });
  expect(gate.manage).not.toHaveBeenCalled();
});

it("falhas no banco ou na assinatura não viram ficha vazia e não vazam detalhes", async () => {
  for (const fail of ["admin_profiles", "owner_records"]) {
    const { context } = session(admin, { id: ownerId }, fail);
    expect(await run({ context, data })).toEqual({ status: "unavailable" });
  }
  expect(gate.manage).not.toHaveBeenCalled();
  gate.manage.mockRejectedValueOnce(new Error("informação interna"));
  expect(await run({ context: session().context, data })).toEqual({ status: "unavailable" });
});
