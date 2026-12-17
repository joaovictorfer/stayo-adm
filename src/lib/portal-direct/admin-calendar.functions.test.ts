import { beforeEach, expect, it, vi } from "vitest";
import { consultGuideCalendar } from "./admin-calendar.functions";

const gate = vi.hoisted(() => ({
  method: "",
  guard: {},
  middleware: [] as unknown[],
  read: vi.fn(),
  header: vi.fn(),
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: gate.guard }));
vi.mock("@tanstack/react-start/server", () => ({ setResponseHeader: gate.header }));
vi.mock("./guide.server", () => ({ readAdminGuide: gate.read }));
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

const run = consultGuideCalendar as unknown as (input: unknown) => Promise<unknown>;
const actor = crypto.randomUUID();
const project = {
  id: "11111111-1111-4111-8111-111111111111",
  code: "IMP-12000",
  core_property_id: "22222222-2222-4222-8222-222222222222",
  operational_status: "operacao",
  updated_at: "2026-12-01T00:00:00Z",
};
const data = {
  implementationId: project.id,
  expectedPropertyId: project.core_property_id,
  month: "2026-12",
};
const admin = { id: actor, active: true, role: "admin" };
function session(profile: typeof admin | null = admin, row: typeof project | null = project) {
  const db = { profile, row, fail: "" };
  const from = vi.fn((table: string) => ({
    select: () => ({
      eq: (field: string, id: string) => ({
        maybeSingle: async () => {
          const record =
            table === "admin_profiles"
              ? db.profile
              : table === "implementation_projects"
                ? db.row
                : null;
          return {
            data: field === "id" && record?.id === id ? { ...record } : null,
            error: table === db.fail ? new Error("interno") : null,
          };
        },
      }),
    }),
  }));
  return { db, from, context: { supabase: { from }, userId: actor } };
}
beforeEach(() => {
  vi.resetAllMocks();
  gate.read.mockResolvedValue({ code: "RV-A102", nights: {} });
});

it("exige sessão e rejeita identificador inválido, período ou privilégio injetado", async () => {
  expect(gate.method).toBe("POST");
  expect(gate.middleware).toEqual([gate.guard]);
  const { context, from } = session();
  for (const change of [
    { implementationId: "a" },
    { expectedPropertyId: "" },
    { month: "2026-13" },
    { month: "2026-01-15" },
    { role: "admin" },
    { propertyId: project.core_property_id },
  ])
    await expect(run({ context, data: { ...data, ...change } })).rejects.toThrow();
  expect(from).not.toHaveBeenCalled();
  expect(gate.read).not.toHaveBeenCalled();
});

it.each(["admin", "super_admin"])(
  "consulta mensal de %s revalida a ficha e a permissão antes de exibir",
  async (role) => {
    const { context, from } = session({ ...admin, role });
    const stay = {
      state: "occupied",
      origin: "Booking.com",
      checkIn: "2026-12-30",
      checkOut: "2027-01-02",
      private: "interno",
    };
    gate.read.mockResolvedValue({
      code: "RV-A102",
      nights: {
        "2026-12-31": stay,
        "2026-12-30": stay,
        "2026-12-01": { state: "blocked" },
        "2026-12-02": { state: "blocked" },
        "2026-12-10": { state: "unknown" },
      },
    });
    const result = await run({ context, data });
    expect(result).toEqual({
      status: "ready",
      code: "RV-A102",
      checkedAt: expect.any(String),
      periods: [
        { from: "2026-12-01", until: "2026-12-03", state: "blocked", origin: null },
        { from: "2026-12-10", until: "2026-12-11", state: "unknown", origin: null },
        { from: stay.checkIn, until: stay.checkOut, state: "occupied", origin: stay.origin },
      ],
    });
    expect(gate.read).toHaveBeenCalledWith(project.core_property_id, "2026-12-01", "2027-01-01");
    expect(gate.header).toHaveBeenCalledWith("Cache-Control", "private, no-store");
    expect(from.mock.calls.flat()).toEqual([
      "admin_profiles",
      "implementation_projects",
      "admin_profiles",
      "implementation_projects",
    ]);
  },
);

it("recusa perfis sem autorização e registros sem visibilidade na RLS", async () => {
  for (const { context } of [
    ...["commercial", "operations", "finance", "viewer", "anon"].map((role) =>
      session({ ...admin, role }),
    ),
    session(null),
    session({ ...admin, active: false }),
    session(admin, null),
  ])
    expect(await run({ context, data })).toEqual({ status: "denied" });
  expect(gate.read).not.toHaveBeenCalled();
});

it("retém o piloto e a IMP-00007 mesmo em caso de troca parcial de chaves", async () => {
  for (const change of [
    ...["IMP-00007", "IMP-00015", "IMP-00023", "IMP-00024"].map((code) => ({ code })),
    { id: "aa6bcfe3-daff-48a8-b5da-7968fcb68e50" },
    { id: "e5c7fbb5-fc64-447a-b2af-01817517c57b" },
    { core_property_id: "8a63f56b-9d47-4c25-809f-6bf54f0b1d9a" },
    { core_property_id: "828b38a7-9250-48f5-9633-6f11b4183015" },
    { core_property_id: "179ea1e1-2512-497b-9d3e-05c4c4c15cd8" },
    { operational_status: "implantacao" },
  ]) {
    const row = { ...project, ...change };
    const { context } = session(admin, row);
    expect(
      await run({
        context,
        data: { ...data, implementationId: row.id, expectedPropertyId: row.core_property_id },
      }),
    ).toEqual({ status: "review" });
  }
  expect(
    await run({
      context: session().context,
      data: { ...data, expectedPropertyId: crypto.randomUUID() },
    }),
  ).toEqual({ status: "review" });
  expect(gate.read).not.toHaveBeenCalled();
});

it("não entrega leitura em andamento se mudar o acesso, a revisão ou o vínculo", async () => {
  const { context, db } = session();
  for (const change of [
    { updated_at: "2026-12-02T00:00:00Z" },
    { core_property_id: crypto.randomUUID() },
  ]) {
    db.row = project;
    gate.read.mockImplementationOnce(async () => {
      db.row = { ...project, ...change };
      return { code: "RV-A102", nights: {} };
    });
    expect(await run({ context, data })).toEqual({ status: "review" });
  }
  db.row = project;
  gate.read.mockImplementationOnce(async () => {
    db.profile = null;
    return { code: "RV-A102", nights: {} };
  });
  expect(await run({ context, data })).toEqual({ status: "denied" });
});

it("distingue falha de consulta de resposta sem registros", async () => {
  const { context, db } = session();
  for (const fail of ["admin_profiles", "implementation_projects"]) {
    db.fail = fail;
    expect(await run({ context, data })).toEqual({ status: "unavailable" });
  }
  expect(gate.read).not.toHaveBeenCalled();
  db.fail = "";
  gate.read.mockRejectedValueOnce(new Error("interno"));
  expect(await run({ context, data })).toEqual({ status: "unavailable" });
  expect(await run({ context, data })).toMatchObject({ status: "ready", periods: [] });
});
