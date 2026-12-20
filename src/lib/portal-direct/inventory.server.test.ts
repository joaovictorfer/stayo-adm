import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { meta, reservationFixture } from "../stayo-central/fixtures.test-support";
import { readGuideInventory } from "./inventory.server";
import { CENTRAL_BASE_URL } from "../stayo-central/contracts";
import { localISODate, addDaysISO } from "../local-date";

const today = localISODate();
const until = addDaysISO(today, 32);
const wire = vi.fn<typeof fetch>();
const actor = crypto.randomUUID();
const read = (db: ReturnType<typeof session>) =>
  readGuideInventory(
    db as unknown as Parameters<typeof readGuideInventory>[0],
    actor,
    today,
    until,
  );
const prop = (n: number) => ({
  id: crypto.randomUUID(),
  code: "VE-A" + (100 + n),
  property_code: "IMV-" + String(n).padStart(5, "0"),
  status: "ativo",
  owners: [] as { owner_id: string; role: string; status: string }[],
  name: "Nome privado",
  address: "Dado confidencial",
});
const project = (p: ReturnType<typeof prop>, code = "IMP-20001") => ({
  id: crypto.randomUUID(),
  code,
  owner_id: crypto.randomUUID(),
  core_owner_id: null as string | null,
  core_property_id: p.id,
  operational_status: "operacao",
  status: "ativo",
  updated_at: "versão inicial",
});
const stay = (p: ReturnType<typeof prop>, days = 1) => ({
  ...reservationFixture(),
  property_id: p.id,
  id: crypto.randomUUID(),
  source_channel: "Airbnb",
  channel: "Airbnb",
  checkin_date: addDaysISO(today, days),
  checkout_date: addDaysISO(today, days + 2),
});
function session(rows: ReturnType<typeof project>[] = [], role = "admin") {
  const profile = { id: actor, role, active: true };
  const state = { profile: profile as typeof profile | null, rows, denied: false, partial: false };
  return {
    state,
    from: vi.fn((table: string) => {
      if (table === "admin_profiles")
        return {
          select: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: state.profile, error: null }) }),
          }),
        };
      if (table !== "implementation_projects") throw Error("Acesso indevido");
      return {
        select: () => ({
          not: () => ({
            order: async () => ({
              data: structuredClone(state.rows),
              error: state.denied,
              count: state.rows.length + Number(state.partial),
            }),
          }),
        }),
      };
    }),
  };
}
function page(items: unknown[], cursor: string | null = null) {
  return Response.json({
    data: {
      items,
      page: { count: items.length, limit: 100, next_cursor: cursor, has_more: !!cursor },
    },
    meta,
  });
}
function mock(properties: unknown[], reservations: unknown[]) {
  wire.mockImplementation(async (url, init) => {
    if (init?.method !== "GET" || !String(url).startsWith(CENTRAL_BASE_URL + "/admin/"))
      throw Error("URL");
    return new URL(String(url)).pathname.endsWith("/properties")
      ? page(properties)
      : page(reservations);
  });
}
beforeEach(() => {
  vi.stubGlobal("fetch", wire);
  vi.stubEnv("STAYO_API_TOKEN", "synthetic");
  vi.stubEnv("STAYO_API_URL", CENTRAL_BASE_URL);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  wire.mockReset();
});

it.each(["admin", "super_admin"])(
  "lê a carteira por páginas como %s, sem PII nem efeitos externos",
  async (role) => {
    const units = Array.from({ length: 27 }, (_, i) => prop(i + 1));
    const projects = units.slice(0, 21).map((p, i) => project(p, "IMP-" + String(10001 + i)));
    projects[0]!.code = "IMP-00015";
    projects[1]!.code = "IMP-00023";
    const db = session(projects, role);
    const saved = structuredClone(projects);
    const past = Array.from({ length: 100 }, (_, i) => stay(units[3]!, -6 - 3 * i));
    const future = units.flatMap((p, i) =>
      Array.from({ length: i < 12 ? 3 : 2 }, (_, n) => stay(p, 90 * n)),
    );
    const block = { ...stay(units[3]!, 5), is_block: true };
    const cancelled = { ...stay(units[3]!, 8), status: "cancelled" };
    wire
      .mockResolvedValueOnce(page(units.slice(0, 10), "next"))
      .mockResolvedValueOnce(page(units.slice(10)))
      .mockResolvedValueOnce(page(past, "next"))
      .mockResolvedValueOnce(page([...future, block, cancelled]));
    const r = await read(db);
    if (r.status !== "ready") throw Error();
    expect(r.items).toHaveLength(27);
    expect(r.items.reduce((n, i) => n + i.upcoming!, 0)).toBe(66);
    expect(r.items.filter((i) => i.guideStatus === "ready")).toHaveLength(19);
    expect(r.items.filter((i) => i.guideStatus === "review")).toHaveLength(8);
    expect(
      r.items
        .filter((i) => i.guideStatus === "review")
        .every((i) => i.code === null && Object.keys(i.nights).length === 0),
    ).toBe(true);
    const entry = r.items.find((i) => i.label === units[3]!.code)!;
    expect(entry.blocks).toBe(1);
    expect(entry.nights[today]).toMatchObject({ state: "occupied", origin: "Airbnb" });
    expect(entry.nights[block.checkin_date]?.state).toBe("blocked");
    expect(entry.nights[cancelled.checkin_date]).toBeUndefined();
    expect(projects).toEqual(saved);
    expect(
      wire.mock.calls.map(([u, init]) => [String(u).slice(CENTRAL_BASE_URL.length), init?.method]),
    ).toEqual([
      ["/admin/properties?limit=100", "GET"],
      ["/admin/properties?limit=100&cursor=next", "GET"],
      ["/admin/reservations?limit=100&include_blocks=true", "GET"],
      ["/admin/reservations?limit=100&include_blocks=true&cursor=next", "GET"],
    ]);
    for (const secret of [
      actor,
      units[3]!.id,
      projects[3]!.id,
      projects[3]!.owner_id,
      block.id,
      block.guest_name!,
      "Nome privado",
      "Dado confidencial",
      "synthetic",
    ])
      expect(JSON.stringify(r)).not.toContain(secret);
  },
);

it.each(["commercial", "operations", "finance", "viewer", "proprietario", "", "anon"])(
  "recusa %s antes de consultar a origem",
  async (role) => {
    expect(await read(session([], role))).toEqual({ status: "denied" });
    expect(wire).not.toHaveBeenCalled();
  },
);
it("nega perfil inativo, ausente, divergente ou RLS incompleta", async () => {
  const db = session();
  db.state.profile!.active = false;
  expect((await read(db)).status).toBe("denied");
  db.state.profile!.active = true;
  db.state.profile!.id = crypto.randomUUID();
  expect((await read(db)).status).toBe("denied");
  db.state.profile = null;
  expect((await read(db)).status).toBe("denied");
  const partial = session();
  partial.state.partial = true;
  await expect(read(partial)).rejects.toThrow();
  expect(wire).not.toHaveBeenCalled();
});
it.each(["role", "project"])("reconfere o escopo na resposta após mudança em %s", async (field) => {
  const p = prop(1);
  const db = session([project(p)]);
  wire.mockResolvedValueOnce(page([p])).mockImplementationOnce(async () => {
    if (field === "role") db.state.profile = null;
    else db.state.rows[0]!.core_property_id = crypto.randomUUID();
    return page([stay(p)]);
  });
  if (field === "role") expect(await read(db)).toEqual({ status: "denied" });
  else await expect(read(db)).rejects.toThrow();
});
it.each(["duplicate", "error", "cursor", "broken"])(
  "não entrega leitura truncada em %s",
  async (field) => {
    const p = prop(1),
      r = stay(p);
    wire
      .mockResolvedValueOnce(page([p]))
      .mockResolvedValueOnce(page([r], "more"))
      .mockResolvedValueOnce(
        field === "duplicate"
          ? page([r])
          : field === "cursor"
            ? page([stay(p, 10)], "more")
            : field === "error"
              ? new Response("", { status: 403 })
              : page([]),
      );
    await expect(read(session([project(p)]))).rejects.toThrow();
  },
);
it("não associa por semelhança, contém UUIDs em revisão e separa falhas de imóveis sem reservas", async () => {
  const units = Array.from({ length: 7 }, (_, i) => prop(i + 1));
  units[0]!.id = "179ea1e1-2512-497b-9d3e-05c4c4c15cd8";
  units[1]!.id = "828b38a7-9250-48f5-9633-6f11b4183015";
  units[2]!.id = "8a63f56b-9d47-4c25-809f-6bf54f0b1d9a";
  const rows = units.map((p, i) => project(p, "IMP-" + String(30000 + i)));
  rows[3]!.operational_status = "comercial";
  rows.push(project(prop(20), "IMP-00007"));
  mock(units, [
    ...units.slice(0, 4).map((p) => stay(p)),
    { ...stay(units[4]!), checkin_date: null },
    stay(prop(99)),
    stay(units[6]!, -1),
  ]);
  const r = await read(session(rows));
  if (r.status !== "ready") throw Error();
  expect(r.unmatched).toBe(1);
  expect(r.absent).toBe(1);
  expect(r.items.slice(0, 4).every((i) => i.guideStatus === "review" && i.code === null)).toBe(
    true,
  );
  expect(r.items[4]).toMatchObject({ guideStatus: "unavailable", upcoming: null });
  expect(r.items[5]).toMatchObject({ guideStatus: "ready", upcoming: 0 });
  expect(r.items[6]!.nights[today]?.checkIn).toEqual(addDaysISO(today, -1));
});

it("omite apenas a reserva sob conferência, inclusive após realocação, sem mudar a origem", async () => {
  const hash = await import("../api/token-hash");
  const p = prop(1);
  const item = stay(p);
  const realHash = hash.hashToken;
  const spy = vi
    .spyOn(hash, "hashToken")
    .mockImplementation(async (value) =>
      value === "guide-review:v1:" + item.id
        ? "95806061e473e100c1a9c62621074cd2bd53d284cf00675dc813b9173ad9f898"
        : realHash(value),
    );
  try {
    const db = session([project(p)]);
    mock([p], [item, stay(p, 10)]);
    const r = await read(db);
    if (r.status !== "ready") throw Error();
    const row = r.items[0]!;
    expect(row).toMatchObject({ upcoming: 1, disputed: 1, guideStatus: "ready" });
    expect(row.nights[item.checkin_date]).toEqual({
      state: "unknown",
      quality: "partial",
      arrival: null,
      departure: null,
    });
    expect(row.nights[addDaysISO(today, 10)]?.origin).toBe("Airbnb");
    expect(item.status).toBe("confirmed");
    const moved = prop(2);
    mock([moved], [{ ...item, property_id: moved.id }]);
    const movedResult = await read(session([project(moved)]));
    expect(movedResult).toMatchObject({ items: [{ upcoming: 0, disputed: 1 }] });
    mock([p], [{ ...item, status: "cancelled" }]);
    expect(await read(db)).toMatchObject({ items: [{ upcoming: 0, disputed: 0, nights: {} }] });
  } finally {
    spy.mockRestore();
  }
});

it("grade interna do Guia mostra por UUID oficial inclusive pendências, sem associar a ficha invertida ou sem vínculo", async () => {
  const a = prop(4),
    b = prop(5),
    c = prop(6);
  const p = project(a, "IMP-00015");
  const db = session([p, project(b)]);
  mock([a, b, c], [stay(a), stay(b, 3), stay(c, 7)]);
  const snapshot = await readGuideInventory(
    db as unknown as Parameters<typeof readGuideInventory>[0],
    actor,
    today,
    until,
    true,
  );
  if (snapshot.status !== "ready") throw Error();
  expect(snapshot.items.map((i) => i.code)).toEqual([null, "IMP-20001", null]);
  expect(snapshot.items.map((i) => i.reason)).toEqual(["withheld", "noTitle", "unlinked"]);
  expect(snapshot.items.map((i) => Object.keys(i.nights)[0])).toEqual(
    [1, 3, 7].map((d) => addDaysISO(today, d)),
  );
  expect(JSON.stringify(snapshot)).not.toContain("IMP-00015");
  db.state.profile!.role = "commercial";
  expect(
    (
      await readGuideInventory(
        db as unknown as Parameters<typeof readGuideInventory>[0],
        actor,
        today,
        until,
        true,
      )
    ).status,
  ).toBe("denied");
});
