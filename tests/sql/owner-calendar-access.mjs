// Na raiz do Admin, com PostgreSQL 15+ e pgcrypto:
// PATH="$(pg_config --bindir):$PATH" node tests/sql/owner-calendar-access.mjs
// Cluster temporário novo, apenas loopback com senha descartável, sem usar DATABASE_URL.
import { strict as assert } from "node:assert";
import { randomBytes, randomUUID, randomInt } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { checkConflicts } from "./owner-calendar-conflicts.mjs";
import { partiesFixture, checkParticipants } from "./owner-calendar-participants.mjs";

const dir = mkdtempSync("/tmp/stayo-owner-");
const db = join(dir, "cluster");
const run = (cmd, ...args) =>
  execFileSync(cmd, ["-D", db, ...args], { env: { PATH: process.env.PATH, LC_ALL: "C" } });
const port = randomInt(49152, 65535);
const password = randomUUID();
const pwfile = join(dir, "pw");
writeFileSync(pwfile, password + "\n", { mode: 0o600 });
const sql = postgres({
  host: "127.0.0.1",
  port,
  user: "postgres",
  database: "postgres",
  ssl: false,
  password,
});
const hash = () => randomBytes(32).toString("hex");
const [actor, owner, core, a, b] = Array.from({ length: 5 }, () => randomUUID());
const base = { owner_id: owner, actor_id: actor };
const scope = { core_owner_id: core, property_ids: [a, b], access_revision: hash() };
const token = hash();
const issue = { ...base, ...scope, token_hash: token };
const roles = ["super_admin", "admin", "operations", "commercial", "finance", "viewer"];
const people = [actor, ...roles.slice(1).map(() => randomUUID()), randomUUID()];
const call = (action, args, role = "service_role") =>
  sql.begin(async (tx) => {
    await tx.unsafe("set local role " + role);
    const [row] =
      await tx`select public.owner_calendar_access(${action},${tx.json(args)}) as result`;
    return row.result;
  });
const deny = (res, code = "scope") => assert.deepEqual(res, { ok: false, code });
const allow = (res) => {
  assert.equal(res.ok, true, JSON.stringify(res));
  return res;
};
const install = async () => {
  const tx = await sql.reserve();
  try {
    await tx.unsafe(readFileSync("docs/proposals/owner-calendar/access.sql", "utf8"));
  } catch (err) {
    await tx.unsafe("rollback");
    throw err;
  } finally {
    tx.release();
  }
};
const check = async (restricted = false) =>
  sql.begin("read only", async (tx) => {
    if (restricted) await tx.unsafe("set local role authenticated");
    const [result] = await tx.unsafe(
      readFileSync("docs/proposals/owner-calendar/preflight-admin.sql", "utf8"),
    );
    return result;
  });
const waitForReader = async (tx) => {
  for (let i = 0; i < 100; i++) {
    const [wait] = await tx`select exists(
      select from pg_locks where not granted and pg_backend_pid()=any(pg_blocking_pids(pid))
    ) as blocked`;
    if (wait.blocked) return;
    await tx`select pg_sleep(0.01)`;
  }
  assert.fail("A leitura deve aguardar a transação concorrente");
};
let running = false;
try {
  run(
    "initdb",
    "-U",
    "postgres",
    "--no-locale",
    "--encoding=UTF8",
    "--auth=scram-sha-256",
    "--pwfile",
    pwfile,
  );
  run("pg_ctl", "-l", join(dir, "db.log"), "-o", `-F -p ${port} -k '' -h 127.0.0.1`, "-w", "start");
  running = true;
  await sql.unsafe(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql as $$select null::uuid$$;
  `);
  for (const file of [
    "0001_admin_foundation",
    "0002_owner_records",
    "0009_implementation_projects",
  ]) {
    await sql.unsafe(readFileSync(`supabase/migrations/${file}.sql`, "utf8"));
  }
  await assert.rejects(install(), /Coluna operacional/);
  for (const file of [
    "0096_property_operational_classification",
    "0097_preserve_unclassified_property_records",
  ]) {
    await sql.unsafe(readFileSync(`drizzle/migrations/${file}.sql`, "utf8"));
  }
  // Índices exclusivos do fixture. Não instalar importação de proprietários.
  const ownerIndex = () => sql`create unique index fixture_owner_unique
    on owner_records(core_owner_id) where core_owner_id is not null`;
  await ownerIndex();
  const incomplete = /Unicidade imediata/;
  await assert.rejects(install(), incomplete); // Sem a chave de imóvel.
  await sql`create unique index fixture_active_only on implementation_projects(core_property_id)
    where status='ativo' and core_property_id is not null`;
  await assert.rejects(install(), incomplete);
  assert.match((await check()).infra, /unique imóvel=f titular=t RPC=f schema=f/);
  await sql.unsafe(readFileSync("drizzle/migrations/0082_migration.sql", "utf8"));
  await sql`drop index fixture_owner_unique`;
  await sql.unsafe(`
    create index fixture_lookup on owner_records(core_owner_id);
    create unique index fixture_composite on owner_records(core_owner_id,id);
    create unique index fixture_expression on owner_records((core_owner_id::text));
    create unique index fixture_partial on owner_records(core_owner_id) where lifecycle_status='ativo';
    alter table owner_records add constraint fixture_deferred unique(core_owner_id) deferrable;
    grant select on owner_records,implementation_projects to authenticated;
    grant usage on schema auth to authenticated;
  `);
  await assert.rejects(install(), incomplete);
  assert.match((await check()).infra, /unique imóvel=t titular=f RPC=f schema=f/);
  await ownerIndex();
  for (const [i, id] of people.entries()) {
    await sql`insert into auth.users values (${id})`;
    if (roles[i])
      await sql`insert into admin_profiles(id,full_name,role) values (${id},'Perfil',${roles[i]})`;
  }
  await sql`insert into owner_records(id,name,lifecycle_status,core_owner_id) values (${owner},'Teste','ativo',${core})`;
  for (const [code, id] of [
    ["A", a],
    ["B", b],
  ]) {
    await sql`insert into implementation_projects(code,status,operational_status,owner_id,core_owner_id,core_property_id)
      values (${code},'ativo','operacao',${owner},${core},${id})`;
  }
  await assert.rejects(install(), /Tabela de participantes/);
  await sql.unsafe(partiesFixture);
  await sql.unsafe(
    "alter table implementation_owners alter constraint implementation_owners_implementation_id_fkey deferrable",
  );
  await assert.rejects(install(), /Catálogo dos participantes/);
  await sql.unsafe(
    "alter table implementation_owners alter constraint implementation_owners_implementation_id_fkey not deferrable",
  );
  await checkParticipants(sql);
  const clean = await check();
  assert.equal(clean.visibilidade, "2/2 SELECT sem RLS efetiva");
  assert.match(clean.infra, /unique imóvel=t titular=t RPC=f schema=f/);
  assert.match(clean.fichas, /total=2 vinculadas=2 job=2 ativas no job=2/);
  assert.match(
    clean.titulares,
    /coincidente=2 elegíveis isoladas=2 carteiras candidatas=1 duplicados=0/,
  );
  const restricted = await check(true);
  assert.equal(restricted.visibilidade, "BLOQUEADO");
  for (const key of ["infra", "fichas", "titulares", "piloto", "outros"])
    assert.equal(restricted[key], null);
  await install();
  assert.match((await check()).infra, /unique imóvel=t titular=t RPC=t schema=t/);
  console.log("OK · preflight somente leitura, RLS parcial e pré-requisitos de instalação");
  for (const role of ["anon", "authenticated", "service_role"]) {
    if (role !== "service_role") {
      await assert.rejects(call("issue", issue, role), { code: "42501" });
      await assert.rejects(call("resolve", { token_hash: token }, role), { code: "42501" });
    }
    await assert.rejects(
      sql.begin(async (tx) => {
        await tx.unsafe("set local role " + role);
        return tx`select * from owner_calendar_private.owner_access_links`;
      }),
      { code: "42501" },
    );
  }
  for (const [i, id] of people.entries()) {
    const result = await call("issue", { ...issue, actor_id: id, token_hash: hash() });
    if (i < 2) allow(result);
    else deny(result, "forbidden");
  }
  await sql`update admin_profiles set active=false where id=${actor}`;
  deny(await call("revoke", base), "forbidden");
  await sql`update admin_profiles set active=true where id=${actor}`;
  const info = allow(await call("subject", base));
  assert.equal(info.core_owner_id, core);
  console.log("OK · gestão por perfil, isolamento da RPC e das tabelas");
  for (const ttl of [0, 2161]) deny(await call("issue", { ...issue, ttl_hours: ttl }), "invalid");
  for (const ids of [[a], [b, b, a], [], [a, b, randomUUID()], [null]])
    deny(await call("issue", { ...issue, property_ids: ids }));
  for (const code of ["IMP-00007", "IMP-00015", "IMP-00023", "IMP-00024"]) {
    await sql`update implementation_projects set code=${code} where core_property_id=${a}`;
    deny(await call("issue", issue));
  }
  await sql`update implementation_projects set code='A' where core_property_id=${a}`;
  for (const id of [
    "aa6bcfe3-daff-48a8-b5da-7968fcb68e50",
    "e5c7fbb5-fc64-447a-b2af-01817517c57b",
  ]) {
    await sql`update implementation_projects set id=${id} where code='A'`;
    deny(await call("issue", issue));
  }
  await sql`update implementation_projects set id=gen_random_uuid() where code='A'`;
  for (const id of [
    "8a63f56b-9d47-4c25-809f-6bf54f0b1d9a",
    "828b38a7-9250-48f5-9633-6f11b4183015",
    "179ea1e1-2512-497b-9d3e-05c4c4c15cd8",
  ]) {
    await sql`update implementation_projects set core_property_id=${id} where code='A'`;
    deny(await call("issue", { ...issue, property_ids: [id, b] }));
  }
  await sql`update implementation_projects set core_property_id=${a} where code='A'`;
  await assert.rejects(
    sql`insert into owner_records(name,core_owner_id)
    values ('Ambíguo',${core})`,
    { code: "23505" },
  );
  await assert.rejects(
    sql`insert into implementation_projects(code,core_property_id)
    values ('Outra',${a})`,
    { code: "23505" },
  );
  // Uma nova ficha inicialmente sem classificação não é uma autorização.
  await sql`insert into implementation_projects(code,owner_id) values ('C',${owner})`;
  await sql`update implementation_projects set operational_status='operacao' where code='C'`;
  deny(await call("issue", issue));
  assert.match((await check()).titulares, /carteiras candidatas=0/);
  await sql`update implementation_projects set operational_status='implantacao' where code='C'`;
  console.log("OK · escopo integral, duplicidades e retenção por código e UUID independentes");

  await checkConflicts({
    sql,
    base,
    scope,
    hash,
    call,
    deny,
    allow,
    waitForReader,
    owner,
    core,
    a,
    b,
  });
  if (process.argv[2]) {
    globalThis.fetch = async () => {
      throw new Error("Transporte externo bloqueado");
    };
    process.env.OWNER_PORTAL_ENABLED = "true";
    const { checkHttp } = await import("./owner-calendar-http.mjs");
    await checkHttp({ root: process.argv[2], sql, base, call, allow, owner, core, a, b });
  }
  const exchanges = Array.from({ length: 3 }, hash);
  const open = (session_hash, previous_hash = null) =>
    call("exchange", { ...scope, token_hash: token, session_hash, previous_hash });
  const verify = (session_hash) => call("verify", { ...scope, session_hash });
  deny(await call("issue", { ...issue, access_revision: null }));
  const issuedLink = allow(await call("issue", issue));
  assert.deepEqual(Object.keys(issuedLink).sort(), [
    "core_owner_id",
    "expires_at",
    "ok",
    "owner_id",
  ]);
  assert.match(issuedLink.expires_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?\+00:00$/);
  deny(
    await call("exchange", {
      ...scope,
      token_hash: token,
      session_hash: hash(),
      access_revision: hash(),
    }),
  );
  deny(await call("resolve", { token_hash: hash() }), "invalid");
  allow(await call("resolve", { token_hash: token }));
  deny(await call("issue", issue), "invalid"); // Colisão não pode encerrar o link anterior.
  deny(await call("issue", { ...issue, property_ids: ["não-é-uuid"] }), "invalid");
  allow(await call("resolve", { token_hash: token }));
  const opened = allow(await open(exchanges[0]));
  assert.deepEqual(Object.keys(opened).sort(), Object.keys(issuedLink).sort());
  assert.match(opened.expires_at, /\+00:00$/);
  deny(await call("verify", { ...scope, session_hash: exchanges[0], access_revision: hash() }));
  allow(await open(exchanges[1]));
  allow(await open(exchanges[2], exchanges[0]));
  deny(await verify(exchanges[0]), "invalid");
  await sql`update implementation_projects set owner_id=null where code='A'`;
  deny(await verify(exchanges[1]));
  await sql`update implementation_projects set owner_id=${owner} where code='A'`;
  allow(await verify(exchanges[1]));
  const before = allow(await call("resolve", { session_hash: exchanges[1] }));
  const after = allow(await call("resolve", { session_hash: exchanges[1], activity: false }));
  assert.equal(before.expires_at, after.expires_at);
  await sql`select pg_sleep(0.005)`; // O Date do JS preserva apenas milissegundos.
  const active = allow(await call("resolve", { session_hash: exchanges[1], activity: true }));
  assert.ok(Date.parse(active.expires_at) > Date.parse(before.expires_at));
  allow(await call("logout", { session_hash: exchanges[1] }));
  deny(await verify(exchanges[1]), "invalid");
  allow(await call("verify", { ...scope, session_hash: exchanges[2], property_ids: [b, a] }));
  await sql`update implementation_projects set core_owner_id=null where code='B'`;
  deny(await verify(exchanges[2]));
  await sql`update implementation_projects set core_owner_id=${core} where code='B'`;
  allow(await verify(exchanges[2]));
  await sql`update implementation_projects set status='pausado' where code='B'`;
  deny(await call("verify", { ...scope, session_hash: exchanges[2], property_ids: [a] }));
  await sql`update implementation_projects set status='ativo' where code='B'`;
  let waiting;
  await sql.begin(async (tx) => {
    await tx`update implementation_projects set operational_status='nao_classificado' where code='B'`;
    waiting = verify(exchanges[2]);
    await waitForReader(tx);
  });
  deny(await waiting);
  deny(await call("issue", { ...issue, token_hash: hash() }));
  deny(await open(hash()));
  assert.match((await check()).titulares, /carteiras candidatas=0/);
  await sql`update implementation_projects set operational_status='operacao' where code='B'`;
  allow(await verify(exchanges[2]));
  await sql`update implementation_projects set id=gen_random_uuid() where code='B'`;
  deny(await verify(exchanges[2]));
  console.log("OK · dispositivos, saída, inatividade, vínculo alterado ou carteira reduzida");

  const tokens = [hash(), hash()];
  const issued = await Promise.all(
    tokens.map((token_hash) => call("issue", { ...issue, token_hash })),
  );
  issued.forEach(allow);
  const current = await Promise.all(tokens.map((token_hash) => call("resolve", { token_hash })));
  assert.equal(current.filter((x) => x.ok).length, 1);
  deny(await verify(exchanges[2]), "invalid");
  const renewed = tokens[current.findIndex((x) => x.ok)];
  const newSession = hash();
  allow(await call("exchange", { ...scope, token_hash: renewed, session_hash: newSession }));
  allow(await call("resolve", { session_hash: newSession }));
  // Uma chamada já em andamento aguarda a decisão de revogação e revalida
  // no banco antes de devolver o calendário. Não há confiança no resolve anterior.
  let pending;
  await sql.begin(async (tx) => {
    await tx.unsafe("set local role service_role");
    const [row] =
      await tx`select public.owner_calendar_access('revoke',${tx.json(base)}) as result`;
    allow(row.result);
    pending = verify(newSession);
    await waitForReader(tx);
  });
  deny(await pending, "invalid");
  deny(await verify(newSession), "invalid");
  deny(await call("resolve", { token_hash: renewed }), "invalid");
  console.log("OK · duas emissões simultâneas, geração única, revogação atômica");

  const rotated = hash();
  allow(await call("issue", { ...issue, token_hash: rotated }));
  await sql`update owner_records set core_owner_id=gen_random_uuid() where id=${owner}`;
  await sql`update owner_records set core_owner_id=${core} where id=${owner}`;
  deny(await call("resolve", { token_hash: rotated }), "invalid");
  const short = hash();
  allow(await call("issue", { ...issue, token_hash: short, ttl_hours: 1 }));
  await sql`update owner_calendar_private.owner_access_links set created_at=created_at-interval '1 hour',
    expires_at=expires_at-interval '1 hour' where token_hash=${short}`;
  deny(await call("resolve", { token_hash: short }), "invalid");
  const another = hash();
  allow(await call("issue", { ...issue, token_hash: another }));
  for (const elapsed of ["30 minutes", "8 hours"]) {
    const s = hash();
    allow(await call("exchange", { ...scope, token_hash: another, session_hash: s }));
    await sql`update owner_calendar_private.owner_access_sessions set
      issued_at=issued_at-${elapsed}::interval, expires_at=expires_at-${elapsed}::interval,
      last_user_activity_at=case when ${elapsed}::text='30 minutes' then last_user_activity_at-interval '30 minutes' else last_user_activity_at end
      where session_hash=${s}`;
    deny(await call("resolve", { session_hash: s, activity: true }), "invalid");
  }
  allow(await call("suspend", { core_owner_id: core, token_hash: another }));
  deny(await call("resolve", { token_hash: another }), "invalid");
  const last = hash();
  const lastSession = hash();
  allow(await call("issue", { ...issue, token_hash: last }));
  allow(await call("exchange", { ...scope, token_hash: last, session_hash: lastSession }));
  await sql`drop index fixture_owner_unique`;
  deny(await call("resolve", { token_hash: last }));
  deny(await call("issue", { ...issue, token_hash: hash() }));
  deny(await verify(lastSession));
  allow(await call("logout", { session_hash: lastSession }));
  allow(await call("revoke", base));
  await sql`create unique index fixture_owner_unique on owner_records(core_owner_id)`;
  assert.match((await check()).infra, /unique imóvel=t titular=t/);
  deny(await call("resolve", { token_hash: last }), "invalid");
  console.log("OK · identidade restaurada, suspensão e expirações de link e sessão");

  for (const [kind, limit] of [
    ["exchange", 5],
    ["read", 60],
  ]) {
    const key_hash = hash();
    const responses = await Promise.all(
      Array.from({ length: limit + 2 }, () => call("rate", { kind, key_hash })),
    );
    assert.equal(responses.filter((x) => x.ok).length, limit);
    assert.equal(responses.filter((x) => x.code === "limited").length, 2);
    await sql`update owner_calendar_private.request_windows set hits=array[clock_timestamp()-interval '1 minute'] where key_hash=${key_hash}`;
    allow(await call("rate", { kind, key_hash }));
  }
  const audit = await sql`select * from audit_logs`;
  assert.ok(audit.some((x) => x.metadata.reason === "identity_changed"));
  assert.ok(audit.some((x) => x.metadata.reason === "revoked"));
  assert.ok(audit.some((x) => x.metadata.result === "forbidden"));
  assert.doesNotMatch(JSON.stringify(audit), /[0-9a-f]{64}|token_hash|session_hash|https?:/);
  console.log("OK · limites concorrentes e auditoria sem credenciais");
} finally {
  await sql.end({ timeout: 1 });
  if (running) run("pg_ctl", "-m", "immediate", "-w", "stop");
  if (!running && existsSync(join(dir, "db.log")))
    console.error(readFileSync(join(dir, "db.log"), "utf8"));
  rmSync(dir, { recursive: true, force: true });
}
