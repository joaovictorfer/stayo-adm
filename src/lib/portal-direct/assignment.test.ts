import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Database } from "../../integrations/supabase/types";
import { meta, reservationFixture } from "../stayo-central/fixtures.test-support";
import { CENTRAL_BASE_URL } from "../stayo-central/contracts";
import { assignedCalendar, assignedPortfolio } from "./assigned-calendar.server";
import { assignmentCommand, type AssignmentCommand } from "./assignment-contract";
import { runAssignment } from "./assignment.server";
import { manage, resolve, seal, resume } from "./link.server";
import { serveDirect } from "./access.server";
import { runStatement } from "./statement.server";
import { statementCommand, type StatementCommand, type StatementState } from "./statement-contract";

const today = "2026-12-20";
const actor = crypto.randomUUID();
const id = () => crypto.randomUUID();
const origin = "https://adm.stayogramado.com.br";
beforeEach(() => {
  vi.stubEnv("STAYO_OWNER_PORTAL_KEY", "synthetic-for-the-calendar-integration-test-only");
  vi.stubEnv("STAYO_API_TOKEN", "synthetic");
  vi.stubEnv("STAYO_API_URL", CENTRAL_BASE_URL);
  vi.useFakeTimers({ now: new Date(today + "T12:00:00Z"), toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Row = Record<string, unknown>;
// O cliente PostgREST real usa exclusivamente esta memória. O Guia só aceita GET
// e retorna dados sintéticos inclusive os campos que nunca devem chegar ao portal.
function fixture() {
  const owners = [0, 1].map(() => ({
    id: id(),
    name: "Ana",
    updated_at: today,
    lifecycle_status: "prospect",
    core_owner_id: null as string | null,
  }));
  const units = [1, 2, 3, 4].map((n) => ({
    id: id(),
    code: "IMV-1000" + n,
    property_code: "AA-B10" + n,
    status: "ativo",
    owners: [] as Row[],
  }));
  const project = {
    id: id(),
    owner_id: owners[0]!.id,
    core_property_id: units[0]!.id,
    code: "IMP-11111",
    updated_at: today,
    core_owner_id: null,
    status: "ativo",
    operational_status: "operacao",
  };
  const profile = { id: actor, active: true, role: "admin" };
  const reverse: { property_id: string }[] = [];
  const events: Row[] = [];
  const parties: Row[] = [];
  const tables: Record<string, Row[]> = {
    admin_profiles: [profile],
    payout_reservations: [],
    implementation_contract_conditions: [],
    property_expenses: [],
    payout_transfers: [],
    owner_records: owners,
    implementation_projects: [project],
    implementation_owners: parties,
    audit_logs: events,
  };
  const faults = { insert: false, incomplete: false, onRead: () => {}, onUnit: () => {} };
  const calls = { database: 0, guide: 0 };
  const writes: Row[][] = [];
  const db = createClient<Database>("https://private.invalid", "synthetic", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (input, init) => {
        const u = new URL(String(input));
        const key = u.pathname.split("/").at(-1)!;
        if (u.hostname !== "private.invalid" || !tables[key]) throw Error("Origem inesperada");
        calls.database++;
        if (init?.method === "POST" && key === "audit_logs") {
          if (faults.insert) return Response.json({ code: "error" }, { status: 500 });
          const value = JSON.parse(String(init.body));
          const rows: Row[] = Array.isArray(value) ? value : [value];
          if (rows.some((r) => r["id"] && events.some((e) => e["id"] === r["id"])))
            return Response.json({ code: "23505" }, { status: 409 });
          writes.push(rows);
          events.push(
            ...rows.map((r) => ({ id: id(), created_at: new Date().toISOString(), ...r })),
          );
          vi.setSystemTime(Date.now() + 1);
          return new Response(null, { status: 201 });
        }
        if (!["GET", "HEAD"].includes(init?.method ?? "")) throw Error("Escrita externa");
        let rows = tables[key]!.filter((row) =>
          Array.from(u.searchParams).every(([k, v]) => {
            if (v.startsWith("eq.")) return row[k] === v.slice(3);
            if (v === "is.null") return row[k] === null;
            if (v.startsWith("in.(")) return v.slice(4, -1).split(",").includes(String(row[k]));
            if (v.startsWith("gte.")) return String(row[k]) >= v.slice(4);
            return true;
          }),
        );
        if (u.searchParams.get("order")?.startsWith("created_at.desc")) rows.reverse();
        if (u.searchParams.has("limit")) rows = rows.slice(0, Number(u.searchParams.get("limit")));
        const headers = {
          "content-range":
            "0-" + Math.max(0, rows.length - 1) + "/" + (rows.length + Number(faults.incomplete)),
        };
        return init?.method === "HEAD"
          ? new Response(null, { headers })
          : Response.json(rows, { headers });
      },
    },
  });
  const reads: string[] = [];
  const page = (items: unknown[]) => ({
    data: { items, page: { count: items.length, limit: 100, has_more: false, next_cursor: null } },
    meta,
  });
  vi.stubGlobal("fetch", async (u: string, init: RequestInit) => {
    if (init.method !== "GET" || !String(u).startsWith(CENTRAL_BASE_URL + "/admin/"))
      throw Error("Provedor indevido");
    calls.guide++;
    const url = new URL(u);
    const end = url.pathname.split("/").at(-1);
    if (end === "owners") return Response.json(page([{ id: actor, properties: reverse }]));
    if (end === "properties") return Response.json(page(units));
    if (end === "reservations") {
      const propertyId = url.searchParams.get("property_id")!;
      reads.push(propertyId);
      faults.onRead();
      return Response.json(
        page([
          {
            ...reservationFixture(),
            id: id(),
            property_id: propertyId,
            checkin_date: "2026-12-19",
            checkout_date: "2026-12-22",
            channel: "Airbnb",
            source_channel: "Airbnb",
            guest_name: "privado",
          },
        ]),
      );
    }
    faults.onUnit();
    if (owners[0]?.core_owner_id && end === owners[0].core_owner_id)
      return Response.json({ data: { id: end, is_active: true, properties: reverse }, meta });
    return Response.json({ data: units.find((p) => p.id === end), meta });
  });
  const run = (cmd: AssignmentCommand) =>
    runAssignment(db, db, actor, assignmentCommand.parse(cmd));
  async function list() {
    const r = await run({ action: "list" });
    if (r.status !== "ready") throw Error("list");
    return r;
  }
  async function command(n = 0, who = 0) {
    const l = await list(),
      p = l.items.find((item) => item.ref === units[n]!.code)!,
      o = l.owners.find((o) => o.id === owners[who]!.id)!;
    return {
      action: "assign" as const,
      ref: p.ref,
      revision: p.revision,
      ownerId: o.id,
      ownerRevision: o.revision,
      start: today,
      end: null,
      confirmed: true as const,
    };
  }
  async function grant(n = 0, who = 0) {
    const out = await run(await command(n, who));
    if (out.status !== "linked") throw Error(out.status);
    const link = await resolve(db, out.code, out.secret);
    if (!link) throw Error("link");
    return { ...out, link };
  }
  return {
    db,
    calls,
    reverse,
    run,
    list,
    command,
    grant,
    owners,
    profile,
    project,
    parties,
    events,
    units,
    faults,
    reads,
    writes,
  };
}

it.each(["commercial", "viewer", "finance", "operations", "anon", ""])(
  "nega %s sem emitir ou buscar uma reserva",
  async (role) => {
    const f = fixture();
    f.profile.role = role;
    expect(await f.run({ action: "list" })).toEqual({ status: "denied" });
    expect(f.events).toHaveLength(0);
  },
);
it("exige confirmação expressa e recusa CPF, papel ou IDs injetados", async () => {
  const f = fixture();
  const cmd = await f.command();
  for (const fields of [
    { confirmed: false },
    { by: actor },
    { cpf: "foo" },
    { propertyId: id() },
    { role: "admin" },
  ])
    expect(assignmentCommand.safeParse({ ...cmd, ...fields }).success).toBe(false);
  expect(await f.run({ ...cmd, start: "2027-02-01" })).toEqual({ status: "blocked" });
  expect(await f.run({ ...cmd, end: "2026-11-01" })).toEqual({ status: "blocked" });
  f.profile.active = false;
  expect(await f.run(cmd)).toEqual({ status: "denied" });
  expect(f.events).toHaveLength(0);
});
it("distingue homônimos, reúne dois imóveis num único link, restringe as noites e permite retirar só um", async () => {
  const f = fixture();
  f.profile.role = "super_admin";
  const list = await f.list();
  expect(f.writes).toHaveLength(0);
  expect(new Set(list.owners.map((o) => o.code)).size).toBe(2);
  const first = await f.grant();
  expect(f.writes[0]).toHaveLength(3);
  expect(first.link.calendarOnly).toBe(true);
  expect(await resume(f.db, first.code, await seal(first.link))).toEqual(first.link);
  const second = await f.grant(1);
  expect(second.secret).toBe(first.secret);
  const other = await f.grant(2, 1);
  expect(other.secret).not.toBe(first.secret);
  expect(JSON.stringify(await f.list())).not.toContain(first.secret);
  for (const value of ["Ana", "privado", first.secret, other.secret])
    expect(JSON.stringify(f.events)).not.toContain(value);
  const wallet = await assignedPortfolio(f.db, first.link);
  expect(wallet.properties.map((x) => x.label).sort()).toEqual(["AA-B101", "AA-B102"]);
  expect(wallet.reports).toEqual([]);
  const rows = await assignedCalendar(f.db, first.link, "2026-12-01", "2027-01-01");
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    expect(Object.keys(row.nights)).toEqual([today, "2026-12-21"]);
    if (row.guideStatus !== "ready") throw Error("Leitura");
    expect(row.nights[today]).toEqual({
      state: "occupied",
      quality: "partial",
      arrival: null,
      departure: null,
    });
  }
  expect(f.reads.sort()).toEqual(
    f.units
      .slice(0, 2)
      .map((u) => u.id)
      .sort(),
  );
  const cmd = await f.command();
  const base = { ref: cmd.ref, revision: cmd.revision, ownerId: cmd.ownerId };
  expect(await f.run({ action: "link", ...base })).toMatchObject({
    status: "linked",
    secret: first.secret,
  });
  expect((await f.run({ action: "link", ...base, ownerId: other.link.ownerId })).status).toBe(
    "blocked",
  );
  expect(await f.run({ action: "remove", ...base, confirmed: true })).toEqual({
    status: "removed",
  });
  expect((await assignedPortfolio(f.db, first.link)).properties.map((x) => x.label)).toEqual([
    "AA-B102",
  ]);
  expect((await assignedPortfolio(f.db, other.link)).properties.map((x) => x.label)).toEqual([
    "AA-B103",
  ]);
  expect((await f.run(cmd)).status).toBe("conflict");
  expect((await f.grant()).secret).toBe(first.secret);
});

it("não amplia link anterior e não revela o acesso de calendário ao comercial", async () => {
  const f = fixture();
  const a = await f.grant();
  for (const action of ["issue", "revoke", "status"] as const)
    expect(await manage(f.db, a.link.ownerId, actor, action, true)).toEqual({ status: "denied" });
  expect((await manage(f.db, a.link.ownerId, actor, "revoke")).status).toBe("empty");
  expect(await resolve(f.db, a.code, a.secret)).toBeNull();
  expect((await f.list()).items[0]?.assignment?.status).toBe("expired");
  const b = await f.grant(1);
  expect(b.secret).not.toBe(a.secret);
  expect((await assignedPortfolio(f.db, b.link)).properties.map((x) => x.label)).toEqual([
    "AA-B102",
  ]);
  await manage(f.db, f.owners[1]!.id, actor, "issue");
  expect((await f.run(await f.command(2, 1))).status).toBe("blocked");
});

it("nega PDF mesmo com sessão de calendário válida, sem consultar dados financeiros", async () => {
  const f = fixture();
  const a = await f.grant();
  const cookie = "__Host-stayo-direct-" + a.code + "=" + (await seal(a.link));
  const req = (action: object) =>
    serveDirect(
      new Request(origin + "/api/public/portal-direct", {
        method: "POST",
        headers: { origin, cookie, "x-stayo-portal": "1", "content-type": "application/json" },
        body: JSON.stringify({ ...action, code: a.code }),
      }),
      f.db,
    );
  const open = await req({ action: "resume" });
  expect(open.status).toBe(200);
  const dto = await open.json();
  expect(dto).toMatchObject({
    calendarOnly: true,
    reports: [],
    properties: [{ label: "AA-B101" }],
  });
  const cal = await req({ action: "calendar", from: today, until: "2026-12-23" });
  expect(cal.status).toBe(200);
  const result = await cal.text();
  for (const forbidden of ["privado", a.secret, f.owners[0]!.id, f.units[0]!.id, "Airbnb"])
    expect(result).not.toContain(forbidden);
  expect((await req({ action: "download", cpf: "00000000000", ref: "a".repeat(64) })).status).toBe(
    403,
  );
});
it("retém imóveis em revisão, conflito entre participantes e seleção de outro titular", async () => {
  const f = fixture();
  expect((await f.run(await f.command(0, 1))).status).toBe("blocked");
  f.parties.push({
    id: id(),
    implementation_id: f.project.id,
    role: "proprietario",
    owner_id: f.owners[1]!.id,
  });
  expect((await f.run(await f.command())).status).toBe("blocked");
  for (const label of ["RV-A106", "VE-D306", "RV-A206"]) {
    f.units[1]!.property_code = label;
    expect((await f.run(await f.command(1))).status).toBe("blocked");
  }
  f.units[1]!.property_code = "AB-X01";
  f.units[1]!.owners.push({ owner_id: id(), status: "ativo", role: "proprietario" });
  expect((await f.run(await f.command(1))).status).toBe("blocked");
  expect(f.writes).toHaveLength(0);
});
it("invalida seleção obsoleta e retém resposta se o titular mudar durante a leitura", async () => {
  const f = fixture();
  const cmd = await f.command();
  f.owners[0]!.name = "Mudou";
  expect((await f.run(cmd)).status).toBe("conflict");
  const a = await f.grant();
  f.faults.onRead = () => {
    f.project.owner_id = f.owners[1]!.id;
  };
  await expect(assignedCalendar(f.db, a.link, today, "2026-12-22")).rejects.toThrow();
  expect(await assignedPortfolio(f.db, a.link)).toMatchObject({ properties: [], reviewing: true });
});
it("rejeita falha parcial, leitura truncada e inserção pelo cliente", async () => {
  const f = fixture();
  const cmd = await f.command();
  f.faults.insert = true;
  await expect(f.run(cmd)).rejects.toThrow();
  expect(f.events).toHaveLength(0);
  f.faults.insert = false;
  f.events.push({ actor_id: actor, entity_type: "owner_calendar_v1", event: "assigned" });
  expect((await f.list()).items[0]!.assignment).toBeNull();
  f.faults.incomplete = true;
  await expect(f.list()).rejects.toThrow();
});
it.each(["mesmo imóvel", "mesma pessoa"])(
  "serializa dois cliques em paralelo, %s",
  async (same) => {
    const f = fixture();
    const a = await f.command(1),
      b = await f.command(same === "mesma pessoa" ? 2 : 1, same === "mesma pessoa" ? 0 : 1);
    const r = await Promise.all([f.run(a), f.run(b)]);
    expect(r.map((x) => x.status).sort()).toEqual(["conflict", "linked"]);
    expect(f.writes).toHaveLength(1);
  },
);

it("não aceita vínculo contraditório disponível apenas no sentido inverso do Guia", async () => {
  const f = fixture();
  const a = await f.grant();
  f.reverse.push({ property_id: f.units[0]!.id });
  expect(await assignedPortfolio(f.db, a.link)).toMatchObject({ properties: [], reviewing: true });
  expect((await f.list()).items[0]?.assignment?.status).toBe("review");
});
it("não concede acesso após a data final nem permite ficha encerrada", async () => {
  const f = fixture();
  const cmd = await f.command();
  const a = await f.run({ ...cmd, end: today });
  if (a.status !== "linked") throw Error();
  const link = await resolve(f.db, a.code, a.secret);
  vi.setSystemTime(Date.parse("2026-12-21T12:00:00Z"));
  expect((await assignedPortfolio(f.db, link!)).properties).toEqual([]);
  expect((await f.list()).items[0]?.assignment?.status).toBe("expired");
  f.project.status = "encerrado";
  expect((await f.list()).items[0]?.blocked).toBeTruthy();
});

function portalRequest(
  db: ReturnType<typeof fixture>["db"],
  body: object,
  width?: string,
  cookie = "",
) {
  return serveDirect(
    new Request(origin + "/api/public/portal-direct", {
      method: "POST",
      headers: {
        origin,
        cookie,
        "x-stayo-portal": "1",
        "content-type": "application/json",
        ...(width && { "x-stayo-calendar": width }),
      },
      body: JSON.stringify(body),
    }),
    db,
  );
}

it("entrega o mês na abertura e na retomada com duas conferências da carteira em vez de três", async () => {
  const f = fixture();
  const { code, secret } = await f.grant();
  const body = { action: "open", code, secret };
  const from = "2026-12-01";
  const until = "2027-01-01";
  f.calls.database = f.calls.guide = 0;
  const previous = await portalRequest(f.db, body);
  expect(previous.status).toBe(200);
  expect(await previous.json()).not.toHaveProperty("initialCalendar");
  const legacy = await portalRequest(
    f.db,
    { action: "calendar", code, from, until },
    undefined,
    previous.headers.get("set-cookie")!.split(";")[0],
  );
  expect(legacy.status).toBe(200);
  const calendar = await legacy.json();
  const previousCalls = { ...f.calls };
  expect(previousCalls).toEqual({ guide: 7, database: 38 });

  f.calls.database = f.calls.guide = 0;
  const next = await portalRequest(f.db, body, "7");
  expect(next.status).toBe(200);
  const dto = await next.json();
  expect(dto).toMatchObject({ code, calendarOnly: true, reports: [], initialCalendar: calendar });
  expect(f.calls).toEqual({ guide: 5, database: 25 });
  expect(f.events.slice(-2).map((e) => e["event"])).toEqual(["opened", "calendar"]);
  for (const input of ["privado", secret, f.units[0]!.id, f.owners[0]!.id, "Airbnb"])
    expect(JSON.stringify(dto)).not.toContain(input);

  const resumed = await portalRequest(
    f.db,
    { action: "resume", code },
    "31",
    next.headers.get("set-cookie")!.split(";")[0],
  );
  expect(resumed.status).toBe(200);
  expect(resumed.headers.has("set-cookie")).toBe(false);
  expect(await resumed.json()).toMatchObject({ initialCalendar: calendar });
  expect(f.reads).toHaveLength(3);
});

it.each([
  ["5", today, "2026-12-25"],
  ["7", "2026-12-14", "2026-12-21"],
  ["31", "2026-12-01", "2027-01-01"],
])(
  "limita a abertura à primeira grade de %s dias e aos imóveis autorizados",
  async (width, from, until) => {
    const f = fixture();
    const { code, secret } = await f.grant();
    await f.grant(1);
    await f.grant(2, 1);
    const response = await portalRequest(f.db, { action: "open", code, secret }, width);
    expect(response.status).toBe(200);
    const dto = await response.json();
    expect(dto.initialCalendar).toMatchObject({ from, until });
    expect(dto.initialCalendar.properties).toHaveLength(2);
    expect(f.reads.sort()).toEqual(
      f.units
        .slice(0, 2)
        .map((unit) => unit.id)
        .sort(),
    );
  },
);

it("distingue a indisponibilidade do Guia de ausência de reserva já na abertura", async () => {
  const f = fixture();
  const { code, secret } = await f.grant();
  f.faults.onRead = () => {
    throw Error("offline");
  };
  const response = await portalRequest(f.db, { action: "open", code, secret }, "5");
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    initialCalendar: { properties: [{ guideStatus: "unavailable", nights: {} }] },
  });
});

it("descarta o mês completo se o vínculo mudar antes de responder e não emite sessão", async () => {
  const f = fixture();
  const { code, secret } = await f.grant();
  f.faults.onRead = () => {
    f.project.owner_id = f.owners[1]!.id;
  };
  const response = await portalRequest(f.db, { action: "open", code, secret }, "7");
  expect(response.status).toBe(503);
  expect(response.headers.has("set-cookie")).toBe(false);
  expect(await response.text()).toBe("");
});

it("não contorna o limite do calendário ao carregar a primeira grade", async () => {
  const f = fixture();
  const { code, secret, link } = await f.grant();
  for (let i = 0; i < 30; i++) {
    f.events.push({
      id: id(),
      actor_id: null,
      entity_id: link.ownerId,
      entity_type: "owner_direct_v1",
      event: "calendar",
      created_at: new Date().toISOString(),
    });
  }
  const response = await portalRequest(f.db, { action: "open", code, secret }, "31");
  expect(response.status).toBe(429);
  expect(f.reads).toHaveLength(0);
});

it("retém a primeira grade após revogação durante a leitura do Guia", async () => {
  const f = fixture();
  const { code, secret, link } = await f.grant();
  f.faults.onRead = () => {
    f.events.push({
      id: id(),
      actor_id: null,
      event: "revoked",
      entity_id: link.ownerId,
      entity_type: "owner_direct_v1",
      created_at: new Date().toISOString(),
    });
  };
  const response = await portalRequest(f.db, { action: "open", code, secret }, "31");
  expect(response.status).toBe(401);
  expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  expect(await response.text()).toBe("");
});

function propertyCommand(f: ReturnType<typeof fixture>) {
  return {
    action: "property" as const,
    implementationId: f.project.id,
    expectedPropertyId: f.project.core_property_id,
  };
}

it("atalho exige o par da ficha e a autorização do imóvel, sem criar ou recuperar um link de outro imóvel", async () => {
  const f = fixture();
  const cmd = propertyCommand(f);
  expect(await f.run(cmd)).toEqual({ status: "pending", ref: f.units[0]!.code });
  expect(f.writes).toHaveLength(0);
  await f.grant(1);
  expect(await f.run(cmd)).toEqual({ status: "pending", ref: f.units[0]!.code });
  const first = await f.grant();
  const count = f.writes.length;
  for (const role of ["admin", "super_admin"]) {
    f.profile.role = role;
    expect(await f.run(cmd)).toEqual({
      status: "linked",
      code: first.code,
      secret: first.secret,
      expiresAt: first.expiresAt,
    });
  }
  for (const bad of [
    { ...cmd, implementationId: id() },
    { ...cmd, expectedPropertyId: f.units[1]!.id },
  ])
    expect(await f.run(bad)).toEqual({ status: "blocked" });
  for (const injected of [
    { role: "admin" },
    { ownerId: f.owners[1]!.id },
    { secret: first.secret },
  ])
    expect(assignmentCommand.safeParse({ ...cmd, ...injected }).success).toBe(false);
  for (const role of ["commercial", "finance", "operations", "viewer", "", "anon"]) {
    f.profile.role = role;
    expect(await f.run(cmd)).toEqual({ status: "denied" });
  }
  f.profile.role = "admin";
  f.profile.active = false;
  expect(await f.run(cmd)).toEqual({ status: "denied" });
  expect(f.writes).toHaveLength(count);
  expect(f.reads).toHaveLength(0);
});

it("atalho rejeita titular divergente, vínculos retidos e mudança durante a leitura", async () => {
  const f = fixture();
  const cmd = propertyCommand(f);
  await f.grant();
  const original = f.project.code;
  for (const code of ["IMP-00015", "IMP-00023", "IMP-00024", "IMP-00007"]) {
    f.project.code = code;
    expect(await f.run(cmd)).toEqual({ status: "blocked" });
  }
  f.project.code = original;
  f.faults.onUnit = () => {
    f.project.owner_id = f.owners[1]!.id;
  };
  expect(await f.run(cmd)).toEqual({ status: "conflict" });
  expect(await f.run(cmd)).toEqual({ status: "blocked" });
  expect(f.writes).toHaveLength(1);
});

it("retirada impede abrir uma carteira mesmo se a pessoa tiver outro imóvel ativo", async () => {
  const f = fixture();
  const cmd = propertyCommand(f);
  const a = await f.grant();
  await f.grant(1);
  const item = (await f.list()).items.find((i) => i.code === f.project.code)!;
  expect(
    await f.run({
      action: "remove",
      confirmed: true,
      ref: item.ref,
      revision: item.revision,
      ownerId: a.link.ownerId,
    }),
  ).toEqual({ status: "removed" });
  expect(await f.run(cmd)).toEqual({ status: "pending", ref: item.ref });
  expect(f.writes).toHaveLength(3);
});

it("atalho legado exige as duas direções de titularidade oficial, sem ler reservas ou financeiro", async () => {
  const f = fixture();
  const subject = id();
  const owner = f.owners[0]!;
  owner.core_owner_id = subject;
  owner.lifecycle_status = "ativo";
  Object.assign(f.project, { core_owner_id: subject });
  f.parties.push({
    id: id(),
    role: "proprietario",
    owner_id: owner.id,
    implementation_id: f.project.id,
  });
  f.units[0]!.owners.push({ owner_id: subject, role: "proprietario", status: "ativo" });
  const issued = await manage(f.db, owner.id, actor, "issue");
  if (issued.status !== "ready") throw Error("Emissão");
  const cmd = propertyCommand(f);
  expect(await f.run(cmd)).toEqual({ status: "blocked" });
  const membership = {
    property_id: f.project.core_property_id,
    role: "proprietario",
    status: "ativo",
    start_date: today,
    end_date: null,
  };
  f.reverse.push(membership);
  expect(await f.run(cmd)).toMatchObject({ status: "linked", secret: issued.secret });
  membership.role = "outro";
  expect(await f.run(cmd)).toEqual({ status: "blocked" });
  expect(f.reads).toEqual([]);
  expect(f.writes).toHaveLength(1);
});

async function statementFixture() {
  const f = fixture();
  f.profile.role = "super_admin";
  const cpf = "52998224725";
  Object.assign(f.owners[0]!, { lifecycle_status: "ativo", document: cpf });
  const { code, link } = await f.grant();
  const cookie = "__Host-stayo-direct-" + code + "=" + (await seal(link));
  const target = {
    propertyId: f.units[0]!.code,
    revision: (await f.list()).items[0]!.revision,
    month: "2026-12",
  };
  const run = (cmd: StatementCommand) => runStatement(f.db, f.db, actor, cmd);
  const ready = async (cmd: StatementCommand) => {
    const state = await run(cmd);
    if (state.status !== "ready") throw Error(state.status);
    return state;
  };
  const req = (body: object) => portalRequest(f.db, { code, ...body }, undefined, cookie);
  const view = async () => await (await req({ action: "resume" })).json();
  const item = {
    id: id(),
    kind: "earning" as const,
    date: today,
    amount: 91234,
    label: "Estadia revisada",
  };
  const seed = () => ready({ ...target, action: "load" });
  const save = async (version: string, amount = 91234) =>
    ready({ ...target, version, action: "save", items: [{ ...item, amount }] });
  const approve = async (state: Extract<StatementState, { status: "ready" }>) =>
    ready({ ...target, version: state.version, action: "approve", itemId: item.id });
  const release = async (state: Extract<StatementState, { status: "ready" }>) =>
    ready({ ...target, version: state.version, action: "release", confirmed: true });
  return { f, cpf, link, code, target, run, ready, req, view, item, seed, save, approve, release };
}

it("separa calendário, minuta cifrada, aprovação de cada linha e PDF do titular", async () => {
  const { f, target, cpf, view, req, seed, item, run, ready, approve, release } =
    await statementFixture();
  const draft = await seed();
  expect(draft.saved).toBe(false);
  const extra = { ...item, id: id(), kind: "forecast" as const, date: "2026-12-28", amount: 12801 };
  const saved = await ready({
    ...target,
    action: "save",
    version: draft.version,
    items: [item, extra],
  });
  expect(saved.approved).toEqual([]);
  expect((await view()).reports).toEqual([]);
  const pending = await approve(saved);
  expect(pending.canRelease).toBe(false);
  expect(
    await run({ ...target, version: pending.version, action: "release", confirmed: true }),
  ).toEqual({ status: "denied" });
  expect(
    await run({ ...target, version: pending.version, action: "approve", itemId: item.id }),
  ).toEqual({ status: "conflict" });
  const complete = await ready({
    ...target,
    version: pending.version,
    action: "approve",
    itemId: extra.id,
  });
  expect(complete.canRelease).toBe(true);
  expect((await view()).reports).toEqual([]);
  expect((await release(complete)).published).toBe(true);
  const dto = await view();
  expect(dto.reports).toHaveLength(1);
  const ref = dto.reports[0].ref;
  expect(dto.reports[0].propertyRef).toBe(dto.properties[0].ref);
  for (const secret of [item.label, "91234", cpf]) {
    expect(JSON.stringify(dto)).not.toContain(secret);
    expect(
      JSON.stringify(
        f.events
          .filter((row) => row["entity_type"] === "owner_statement_v1")
          .map((row) => Object.keys(row["metadata"] as object)),
      ),
    ).not.toContain(secret);
  }
  expect((await req({ action: "download", ref, cpf })).status).toBe(403);
  expect((await req({ action: "statement", ref, cpf: "00000000000" })).status).toBe(403);
  expect((await req({ action: "statement", ref: "b".repeat(64), cpf })).status).toBe(403);
  const pdf = await req({ action: "statement", ref, cpf });
  expect(pdf.status).toBe(200);
  expect(pdf.headers.get("cache-control")).toContain("no-store");
  expect((await pdf.text()).slice(0, 4)).toBe("%PDF");
  expect(f.writes.flat().every((row) => !row["actor_id"])).toBe(true);
});

it("edição reinicia aprovação e conserva a versão liberada até nova publicação", async () => {
  const { seed, save, approve, release, view, req, cpf } = await statementFixture();
  const saved = await save((await seed()).version);
  const first = await release(await approve(saved));
  const report = (await view()).reports[0];
  const edited = await save(first.version, 125075);
  expect(edited.approved).toEqual([]);
  expect(edited.hasPrevious).toBe(true);
  expect(edited.published).toBe(false);
  expect((await view()).reports).toEqual([report]);
  expect((await req({ action: "statement", ref: report.ref, cpf })).status).toBe(200);
  await release(await approve(edited));
  expect((await view()).reports[0].ref).not.toBe(report.ref);
  expect((await req({ action: "statement", ref: report.ref, cpf })).status).toBe(403);
});

it.each(["admin", "finance", "operations", "commercial", "viewer", "anon", ""])(
  "recusa acesso de %s à minuta antes de consultar o Guia",
  async (role) => {
    const { f, run, target } = await statementFixture();
    f.profile.role = role;
    const { guide } = f.calls;
    expect(await run({ ...target, action: "load" })).toEqual({ status: "denied" });
    expect(f.calls.guide).toBe(guide);
  },
);
it("rejeita aprovações injetadas, versões obsoletas, período errado e recebimento futuro", async () => {
  const { target, run, seed, item } = await statementFixture();
  const draft = await seed();
  const save = { ...target, version: draft.version, action: "save" as const, items: [item] };
  expect(statementCommand.safeParse({ ...save, approved: [item.id] }).success).toBe(false);
  expect(statementCommand.safeParse({ ...save, items: [item, item] }).success).toBe(false);
  expect(
    statementCommand.safeParse({ ...save, items: [{ ...item, label: "CPF 52998224725" }] }).success,
  ).toBe(false);
  expect(
    statementCommand.safeParse({ ...target, version: draft.version, action: "release" }).success,
  ).toBe(false);
  for (const date of ["2026-12-01", "2026-12-31", "2027-01-01"]) {
    expect(await run({ ...save, items: [{ ...item, kind: "transfer", date }] })).toEqual({
      status: "denied",
    });
  }
  const attempts = await Promise.all([run(save), run(save)]);
  expect(attempts.map((a) => a.status).sort()).toEqual(["conflict", "ready"]);
  expect(
    (await run({ ...target, action: "approve", version: draft.version, itemId: item.id })).status,
  ).toBe("conflict");
});
it("protege outra pessoa, troca de titular e retirada do vínculo mesmo com sessão e CPF", async () => {
  const { f, cpf, seed, save, approve, release, view, req } = await statementFixture();
  await release(await approve(await save((await seed()).version)));
  const { ref } = (await view()).reports[0];
  const other = await f.grant(1, 1);
  const cookie = "__Host-stayo-direct-" + other.code + "=" + (await seal(other.link));
  expect(
    (
      await portalRequest(
        f.db,
        { code: other.code, action: "statement", ref, cpf },
        undefined,
        cookie,
      )
    ).status,
  ).toBe(403);
  const owner = f.project.owner_id;
  f.project.owner_id = f.owners[1]!.id;
  expect((await req({ action: "statement", ref, cpf })).status).toBe(403);
  f.project.owner_id = owner;
  const row = (await f.list()).items[0]!;
  expect(
    (
      await f.run({
        action: "remove",
        ownerId: owner,
        revision: row.revision,
        ref: row.ref,
        confirmed: true,
      })
    ).status,
  ).toBe("removed");
  expect((await req({ action: "statement", ref, cpf })).status).toBe(403);
  expect((await view()).reports).toEqual([]);
});
it("não publica após troca de CPF, adulteração ou perda de uma decisão", async () => {
  const { f, cpf, seed, save, approve, release, view, req } = await statementFixture();
  await release(await approve(await save((await seed()).version)));
  const { ref } = (await view()).reports[0];
  Object.assign(f.owners[0]!, { document: "00000000000" });
  expect((await req({ action: "statement", ref, cpf })).status).toBe(403);
  Object.assign(f.owners[0]!, { document: cpf });
  const approval = f.events.find((e) => e["event"] === "approve")!;
  approval["metadata"] = { ...(approval["metadata"] as object), box: "x".repeat(50) };
  expect((await req({ action: "statement", ref, cpf })).status).toBe(503);
  f.events.splice(f.events.indexOf(approval), 1);
  expect((await req({ action: "statement", ref, cpf })).status).toBe(503);
  expect((await view()).properties).toHaveLength(1);
});

it("preserva pagamento dividido em revisão sem permitir aprovação ou PDF até classificar a parcela", async () => {
  const { target, seed, ready, view, item, run } = await statementFixture();
  const draft = await seed();
  const extra = {
    ...item,
    id: id(),
    kind: "pending" as const,
    label: "Parcela fora da plataforma",
  };
  const saved = await ready({
    ...target,
    action: "save",
    version: draft.version,
    items: [item, extra],
  });
  const confirmed = await ready({
    ...target,
    action: "approve",
    version: saved.version,
    itemId: item.id,
  });
  expect(confirmed.canRelease).toBe(false);
  expect(
    (await run({ ...target, action: "approve", version: confirmed.version, itemId: extra.id }))
      .status,
  ).not.toBe("ready");
  expect(
    (await run({ ...target, action: "release", version: confirmed.version, confirmed: true }))
      .status,
  ).toBe("denied");
  expect((await view()).reports).toEqual([]);
  const recovered = await seed();
  expect(recovered.items).toEqual([item, extra]);
  const fixed = await ready({
    ...target,
    action: "save",
    version: recovered.version,
    items: [item, { ...extra, kind: "outside" }],
  });
  expect(fixed.approved).toEqual([]);
});
