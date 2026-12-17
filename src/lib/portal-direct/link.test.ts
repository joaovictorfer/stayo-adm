import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ownerPortalCode } from "../owner-portal-code";
import { audit, manage, permit, resolve, resume, seal, stillCurrent } from "./link.server";

const actor = "95c1162f-9b13-41e4-b83e-b43d319770a9";
const owner = "d52b7b38-948f-481d-97e6-90092a86bc84";
const other = "0048486d-a454-44fe-b3a0-2041a80bd240";
const key = "key-for-portal-direct-in-vitest-only".repeat(2);
const day = 86_400_000;
type Db = Parameters<typeof manage>[0];
type Row = Record<string, unknown>;
type Event = Row & { id: string; created_at: string; event: string; actor_id: string | null };

beforeEach(() => {
  vi.stubEnv("STAYO_OWNER_PORTAL_KEY", key);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", undefined);
  vi.useFakeTimers({ now: new Date("2026-12-17T12:00:00Z"), toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

// Cada consulta aplica os filtros do cliente. As instâncias de worker compartilham só as linhas.
function fixture() {
  const owners = [
    { id: owner, lifecycle_status: "prospect", document: "00000000000" },
    { id: other, lifecycle_status: "ativo", document: null },
  ];
  const events: Event[] = [];
  const fault = { read: false, write: false, count: false, missingCount: false };
  const worker = () =>
    ({
      from(table: string) {
        if (!["audit_logs", "owner_records"].includes(table)) throw Error("Tabela indevida");
        return {
          async insert(entry: Event) {
            if (table !== "audit_logs" || fault.write) return { error: Error("falha simulada") };
            events.push({
              ...entry,
              id: entry.id ?? crypto.randomUUID(),
              created_at: new Date().toISOString(),
            });
            vi.setSystemTime(Date.now() + 1);
            return { error: null };
          },
          select(columns: string, options?: { head: boolean; count: string }) {
            const predicates: ((row: Row) => boolean)[] = [];
            const order: string[] = [];
            let limit = Infinity;
            const rows = () => {
              const all: Row[] = table === "owner_records" ? owners : events;
              return all
                .filter((row) => predicates.every((fn) => fn(row)))
                .sort((a, b) => {
                  for (const k of order) {
                    const cmp = String(b[k]).localeCompare(String(a[k]));
                    if (cmp) return cmp;
                  }
                  return 0;
                })
                .slice(0, limit);
            };
            return {
              eq(k: string, v: string) {
                predicates.push((row) => row[k] === v);
                return this;
              },
              is(k: string, v: null) {
                predicates.push((row) => row[k] === v);
                return this;
              },
              in(k: string, v: unknown[]) {
                predicates.push((row) => v.includes(row[k]));
                return this;
              },
              gte(k: string, v: string) {
                predicates.push((row) => String(row[k]) >= v);
                return this;
              },
              order(k: string, o: { ascending: boolean }) {
                expect(o.ascending).toBe(false);
                order.push(k);
                return this;
              },
              limit(n: number) {
                limit = n;
                return this;
              },
              async maybeSingle() {
                const hits = rows();
                const row = hits[0];
                return {
                  data: row ? Object.fromEntries(columns.split(",").map((k) => [k, row[k]])) : null,
                  error: fault.read || hits.length > 1 ? Error("falha simulada") : null,
                };
              },
              then(done: (result: unknown) => void) {
                expect(options).toEqual({ head: true, count: "exact" });
                done({
                  count: fault.missingCount ? null : rows().length,
                  error: fault.count ? Error("falha simulada") : null,
                });
              },
            };
          },
        };
      },
    }) as unknown as Db;
  const db = worker();
  async function issue(id = owner) {
    const code = await ownerPortalCode(id);
    const result = await manage(db, id, actor, "issue");
    if (result.status !== "ready") throw Error("Emissão recusada");
    const link = await resolve(db, code, result.secret);
    if (!link) throw Error("Link sem acesso");
    return { ...result, code, link, cookie: await seal(link) };
  }
  return { owners, events, db, worker, issue, fault };
}

it("consulta sem escrever e recupera a mesma credencial nas recópias", async () => {
  const { db, events, issue } = fixture();
  expect(await manage(db, owner, actor, "status")).toEqual({ status: "empty" });
  expect(events).toHaveLength(0);
  const { secret, expiresAt, link, cookie } = await issue();
  expect(secret).toMatch(/^[a-f0-9]{64}$/);
  expect(Date.parse(expiresAt)).toEqual(Date.parse(events[0]!.created_at) + 90 * day);
  for (const action of ["status", "issue"] as const)
    expect(await manage(db, owner, actor, action)).toEqual({ status: "ready", secret, expiresAt });
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    event: "issued",
    entity_id: owner,
    actor_id: null,
    metadata: { by: actor },
    request_id: expect.stringMatching(/^[0-9a-f]{64}$/),
  });
  for (const action of ["opened", "download_attempt", "download", "closed"] as const)
    await audit(db, link, action);
  expect(
    events
      .slice(1)
      .every(
        (row) =>
          JSON.stringify(row["metadata"]) === JSON.stringify({ generation: link.generation }),
      ),
  ).toBe(true);
  for (const value of [secret, cookie, key, "00000000000", "document", "cpf"])
    expect(JSON.stringify(events)).not.toContain(value);
});

it("nega troca de endereço, sessão, prazo, assinatura ou hash integral", async () => {
  const { db, events, issue } = fixture();
  const a = await issue();
  const b = await issue(other);
  expect(await resume(db, a.code, a.cookie)).toEqual(a.link);
  expect(await resume(db, b.code, a.cookie)).toBeNull();
  expect(await resolve(db, a.code, b.secret)).toBeNull();
  expect(await resolve(db, b.code, a.secret)).toBeNull();
  for (const v of ["", a.secret.slice(0, -1), "a".repeat(64), a.cookie])
    expect(await resolve(db, a.code, v)).toBeNull();
  for (const v of [
    "",
    a.secret,
    b.cookie,
    a.cookie.replace(String(a.link.until), String(a.link.until + 1)),
    a.cookie.slice(0, -1),
  ])
    expect(await resume(db, a.code, v)).toBeNull();
  const row = events[0]!;
  const hash = String(row["request_id"]);
  row["request_id"] = hash.slice(0, -1) + (hash.endsWith("0") ? "1" : "0");
  expect(await resolve(db, a.code, a.secret)).toBeNull();
  expect(await resume(db, a.code, a.cookie)).toBeNull();
});

it("expira em 30 minutos de sessão, limita à vigência do link e permite uma nova geração após 90 dias", async () => {
  const { db, issue } = fixture();
  const a = await issue();
  expect(a.link.until - Date.now()).toBe(1_800_000);
  vi.setSystemTime(a.link.until);
  expect(await resume(db, a.code, a.cookie)).toBeNull();
  const end = Date.parse(a.expiresAt);
  vi.setSystemTime(end - 1000);
  const last = await resolve(db, a.code, a.secret);
  expect(last?.until).toBe(end);
  vi.setSystemTime(end);
  expect(await resolve(db, a.code, a.secret)).toBeNull();
  expect(await resume(db, a.code, await seal(last!))).toBeNull();
  expect(await manage(db, owner, actor, "status")).toEqual({ status: "empty" });
  expect((await issue()).secret).not.toEqual(a.secret);
});

it("revoga o link e as sessões em todos os dispositivos, preservando a outra carteira", async () => {
  const { db, issue } = fixture();
  const a = await issue();
  const b = await issue(other);
  expect(await manage(db, owner, actor, "revoke")).toEqual({ status: "empty" });
  expect(await stillCurrent(db, a.link)).toBe(false);
  expect(await resume(db, a.code, a.cookie)).toBeNull();
  expect(await resolve(db, a.code, a.secret)).toBeNull();
  expect(await resume(db, b.code, b.cookie)).toEqual(b.link);
  const next = await issue();
  expect(next.secret).not.toBe(a.secret);
  expect(await resolve(db, a.code, a.secret)).toBeNull();
  expect(await resume(db, a.code, a.cookie)).toBeNull();
});

it("rotação da chave invalida o link, a sessão e a recópia anteriores", async () => {
  const { db, issue } = fixture();
  const a = await issue();
  vi.stubEnv("STAYO_OWNER_PORTAL_KEY", key + "-rotated");
  expect(await resolve(db, a.code, a.secret)).toBeNull();
  expect(await resume(db, a.code, a.cookie)).toBeNull();
  expect(await manage(db, owner, actor, "status")).toEqual({ status: "empty" });
  expect((await issue()).secret).not.toBe(a.secret);
});

it("ignora eventos de cliente, inclusive se o ator inseriu um evento com hash autêntico", async () => {
  const { db, issue, events } = fixture();
  const a = await issue();
  events.push({
    ...events[0]!,
    id: crypto.randomUUID(),
    event: "revoked",
    actor_id: actor,
    created_at: new Date().toISOString(),
  });
  expect(await resume(db, a.code, a.cookie)).toEqual(a.link);
  events[0]!.actor_id = actor;
  expect(await resolve(db, a.code, a.secret)).toBeNull();
  expect(await resume(db, a.code, a.cookie)).toBeNull();
  expect(await manage(db, owner, actor, "status")).toEqual({ status: "empty" });
});

it("arquivamento e remoção bloqueiam reuso, emissão e acesso em andamento", async () => {
  const { db, issue, owners, events } = fixture();
  const a = await issue();
  owners[0]!.lifecycle_status = "inativo";
  for (let i = 0; i < 2; i++) {
    expect(await stillCurrent(db, a.link)).toBe(false);
    expect(await resume(db, a.code, a.cookie)).toBeNull();
    expect(await resolve(db, a.code, a.secret)).toBeNull();
    for (const op of ["issue", "status"] as const)
      expect(await manage(db, owner, actor, op)).toEqual({ status: "denied" });
    owners.shift();
  }
  expect(events).toHaveLength(1);
});

it("falha fechada com chave ausente, curta ou pública", async () => {
  const { db, events } = fixture();
  for (const k of [undefined, "short", "sb_publishable_" + key]) {
    vi.stubEnv("STAYO_OWNER_PORTAL_KEY", k);
    await expect(manage(db, owner, actor, "issue")).rejects.toThrow();
  }
  expect(events).toHaveLength(0);
});

it("recusa a leitura, emissão e tentativas quando cadastro ou auditoria falham", async () => {
  const { db, issue, fault } = fixture();
  const a = await issue();
  fault.read = true;
  await expect(manage(db, owner, actor, "status")).rejects.toThrow();
  await expect(resolve(db, a.code, a.secret)).rejects.toThrow();
  await expect(resume(db, a.code, a.cookie)).rejects.toThrow();
  fault.read = false;
  fault.write = true;
  await expect(manage(db, other, actor, "issue")).rejects.toThrow();
  await expect(manage(db, owner, actor, "revoke")).rejects.toThrow();
  await expect(permit(db, a.link, "download_attempt")).rejects.toThrow();
  fault.write = false;
  fault.count = true;
  await expect(permit(db, a.link, "download_attempt")).rejects.toThrow();
  fault.count = false;
  fault.missingCount = true;
  await expect(permit(db, a.link, "download_attempt")).rejects.toThrow();
});

it("limita o CPF a cinco tentativas por titular em 15 minutos mesmo após trocar o link", async () => {
  const { db, issue, events } = fixture();
  const a = await issue();
  for (let i = 0; i < 4; i++) expect(await permit(db, a.link, "download_attempt")).toBe(true);
  await manage(db, owner, actor, "revoke");
  const b = await issue();
  expect(await permit(db, b.link, "download_attempt")).toBe(true);
  expect(await permit(db, b.link, "download_attempt")).toBe(false);
  expect(events.filter((e) => e.event === "download_attempt")).toHaveLength(5);
  expect(await permit(db, b.link, "opened")).toBe(true);
  expect(await permit(db, (await issue(other)).link, "download_attempt")).toBe(true);
  vi.setSystemTime(Date.now() + 900001);
  expect(await permit(db, b.link, "download_attempt")).toBe(true);
});

it("uma rajada em várias instâncias nunca autoriza uma sexta comparação de CPF", async () => {
  const { db, issue, worker } = fixture();
  const a = await issue();
  for (let i = 0; i < 3; i++) expect(await permit(db, a.link, "download_attempt")).toBe(true);
  const burst = await Promise.all(
    Array.from({ length: 12 }, () => permit(worker(), a.link, "download_attempt")),
  );
  expect(burst.filter(Boolean).length).toBeLessThanOrEqual(2);
  expect(await permit(worker(), a.link, "download_attempt")).toBe(false);
});

it("encerra inclusive uma cópia do cookie sem derrubar outro aparelho", async () => {
  const { db, issue } = fixture();
  const a = await issue();
  const b = await resolve(db, a.code, a.secret);
  expect(b?.session).not.toBe(a.link.session);
  await audit(db, a.link, "closed");
  expect(await resume(db, a.code, a.cookie)).toBeNull();
  expect(await resume(db, a.code, await seal(b!))).toEqual(b);
});
