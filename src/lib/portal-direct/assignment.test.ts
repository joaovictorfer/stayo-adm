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
    owner_records: owners,
    implementation_projects: [project],
    implementation_owners: parties,
    audit_logs: events,
  };
  const faults = { insert: false, incomplete: false, onRead: () => {} };
  const writes: Row[][] = [];
  const db = createClient<Database>("https://private.invalid", "synthetic", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (input, init) => {
        const u = new URL(String(input));
        const key = u.pathname.split("/").at(-1)!;
        if (u.hostname !== "private.invalid" || !tables[key]) throw Error("Origem inesperada");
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
