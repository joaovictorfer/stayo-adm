// node tests/sql/owner-import.mjs (Linux/macOS, PostgreSQL 16 no PATH, usuário não root).
// Aceita apenas loopback no cluster temporário privado com senha aleatória, sem URL externa.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomInt, randomUUID as uuid } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import postgres from "postgres";

const sqlFile = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const proposal = sqlFile("../../docs/proposals/owner-import-v1.sql");

async function cluster(t) {
  const dir = realpathSync(mkdtempSync("/tmp/stayo-import-"));
  const data = dir + "/data";
  const host = "127.0.0.1",
    port = randomInt(49152, 65536),
    password = uuid();
  const run = (bin, ...args) =>
    execFileSync(bin, ["-D", data, ...args], {
      env: { PATH: process.env.PATH, HOME: dir, LC_ALL: "C" },
    });
  const clients = [];
  let started = false;
  t.after(async () => {
    await Promise.allSettled(clients.map((db) => db.end({ timeout: 2 })));
    if (started) run("pg_ctl", "-w", "-m", "fast", "stop");
    rmSync(dir, { recursive: true, force: true });
  });
  writeFileSync(dir + "/pw", password + "\n", { mode: 0o600 });
  run(
    "initdb",
    "-U",
    "postgres",
    "-N",
    "-E",
    "UTF8",
    "--auth=scram-sha-256",
    "--pwfile=" + dir + "/pw",
  );
  try {
    run("pg_ctl", "-l", dir + "/log", "-o", `-h ${host} -k '' -p ${port}`, "-w", "start");
  } catch (cause) {
    throw new Error(readFileSync(dir + "/log", "utf8"), { cause });
  }
  started = true;
  for (let i = 0; i < 3; i++) {
    const client = postgres({
      host,
      port,
      password,
      ssl: false,
      database: "postgres",
      user: "postgres",
      max: 1,
      connection: { statement_timeout: 12000 },
    });
    clients.push(client);
    const [settings] = await client`select current_setting('data_directory') as dir,
      current_setting('listen_addresses') as listen, host(inet_server_addr()) as tcp`;
    assert.deepEqual(settings, { dir: data, listen: host, tcp: host });
  }
  const [db, first, second] = clients;
  await db.unsafe(sqlFile("./owner-import-fixture.sql")).simple();
  await first`set role service_role`;
  await second`set role service_role`;
  return { db, first, second };
}

const admin = uuid();
async function rpc(
  sql,
  {
    id,
    property,
    version,
    owner = null,
    external = null,
    local = null,
    core,
    actor = admin,
    preview = false,
    name = "Novo",
  },
) {
  // O PostgREST preserva os microssegundos do JSON. Evitar conversão do parâmetro para Date.
  const [row] = await sql`select public.import_owner_v1(
    ${actor}, ${id}, ${property}, ${version}::text::timestamptz, ${owner}, ${external},
    ${local}, ${core}, ${name}, '11999999999', 'novo@example.invalid', ${preview}
  ) as result`;
  return row.result;
}

// A primeira RPC já gravou, mas a sessão só faz COMMIT após o PostgreSQL confirmar
// o bloqueio da segunda. Não inferimos concorrência pela duração de um sleep.
async function race(first, second, left, right) {
  const [{ pid }] = await second`select pg_backend_pid() as pid`;
  const { waiting } = await first.begin(async (tx) => {
    assert.equal(await rpc(tx, left), "created");
    const waiting = rpc(second, right);
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const [row] = await tx`select pg_backend_pid() = any(pg_blocking_pids(${pid})) as blocked`;
      if (row.blocked) return { waiting };
      await Promise.race([
        delay(15),
        waiting.then((result) => assert.fail("Sem bloqueio: " + result)),
      ]);
    }
    assert.fail("Segunda sessão não ficou bloqueada pela primeira");
  });
  return waiting;
}

test("import_owner_v1 em PostgreSQL descartável", async (t) => {
  const { db, first, second } = await cluster(t);
  async function project({ owner = null, external = null, code = "NORMAL", core = uuid() } = {}) {
    const [row] =
      await db`insert into implementation_projects(id, code, core_property_id, owner_id, core_owner_id)
      values (gen_random_uuid(), ${code}, gen_random_uuid(), ${owner}, ${external})
      returning id, core_property_id as property, updated_at::text as version`;
    return { ...row, owner, external, core };
  }
  async function snapshot() {
    const [row] = await db`select
      (select jsonb_agg(o order by id) from owner_records o) as owners,
      (select jsonb_agg(p order by id) from implementation_projects p) as projects,
      (select jsonb_agg(i order by implementation_id, owner_id) from implementation_owners i) as parties,
      (select jsonb_agg(a order by owner_id) from owner_portal_accounts a) as accounts,
      (select jsonb_agg(v order by implementation_id) from owner_portal_invitations v) as invites`;
    return row;
  }
  const old = uuid(),
    oldCore = uuid();
  await db`insert into owner_records(id,name,phone,email,document,core_owner_id,lifecycle_status)
    values (${old},'Original','1100','anterior@example.invalid','DOC',${oldCore},'ativo'),
      (gen_random_uuid(),'Sem ID A',null,null,null,null,'prospect'),
      (gen_random_uuid(),'Sem ID B',null,null,null,null,'prospect')`;
  const original = await snapshot();

  await t.test(
    "índice rejeita duplicata histórica, inclusive inativa, e aceita vários UUIDs nulos",
    async () => {
      const duplicate = uuid();
      await db`insert into owner_records(id,name,core_owner_id,lifecycle_status) values (${duplicate},'Legado',${oldCore},'inativo')`;
      const before = await snapshot();
      const readings = await db
        .unsafe(sqlFile("../../docs/proposals/owner-import-preflight.sql"))
        .simple();
      const [counts] = readings.find((rows) => rows[0]?.duplicated_keys !== undefined);
      assert.equal(Number(counts.duplicated_keys), 1);
      assert.equal(Number(counts.excess_records), 1);
      assert.equal(Number(counts.without_core), 2);
      await assert.rejects(db.unsafe(proposal).simple(), { code: "23505" });
      await db`rollback`;
      assert.deepEqual(await snapshot(), before);
      await db`delete from owner_records where id = ${duplicate}`;
      await db.unsafe(proposal).simple();
      await assert.rejects(
        db`insert into owner_records(name,core_owner_id) values ('Duplicado',${oldCore})`,
        { code: "23505" },
      );
      assert.deepEqual(await snapshot(), original);
    },
  );

  const a = await project();
  await t.test("grants, perfis ativos e prévia sem efeitos", async () => {
    const before = await snapshot();
    const root = uuid();
    await db`insert into admin_profiles values (${admin},true,'admin'), (${root},true,'super_admin')`;
    for (const role of ["anon", "authenticated", "service_role"]) {
      const [grant] = await db`select has_function_privilege(${role}, oid, 'EXECUTE') as allowed
        from pg_proc where proname = 'import_owner_v1'`;
      assert.equal(grant.allowed, role === "service_role");
      if (grant.allowed) continue;
      await assert.rejects(
        db.begin(async (tx) => {
          await tx`set local role ${tx(role)}`;
          return rpc(tx, a);
        }),
        { code: "42501" },
      );
    }
    for (const role of ["commercial", "finance", "operations", "viewer", "admin", "super_admin"]) {
      const actor = uuid();
      await db`insert into admin_profiles values (${actor}, ${!role.endsWith("admin")}, ${role})`;
      await assert.rejects(rpc(first, { ...a, actor }), { code: "42501" });
    }
    await assert.rejects(rpc(first, { ...a, actor: uuid() }), { code: "42501" });
    await first.begin("read only", async (tx) => {
      for (const actor of [admin, root]) {
        assert.equal(await rpc(tx, { ...a, actor, preview: true }), "created");
        assert.equal(
          await rpc(tx, { ...a, actor, core: oldCore, local: old, preview: true }),
          "linked",
        );
      }
    });
    assert.deepEqual(await snapshot(), before);
  });

  await t.test(
    "duas fichas em paralelo compartilham um só cadastro e preservam seus contatos",
    async () => {
      const b = await project({ core: a.core });
      assert.equal(await race(first, second, a, { ...b, name: "Não substituir" }), "linked");
      const state = await snapshot();
      const matches = state.owners.filter((o) => o.core_owner_id === a.core);
      assert.equal(matches.length, 1);
      assert.equal(matches[0].name, "Novo");
      assert.equal(matches[0].lifecycle_status, "prospect");
      for (const request of [a, b]) {
        const p = state.projects.find((p) => p.id === request.id);
        assert.equal(p.owner_id, matches[0].id);
        assert.equal(p.core_owner_id, a.core);
        assert.equal(
          await rpc(first, {
            ...request,
            local: p.owner_id,
            owner: p.owner_id,
            external: a.core,
            version: p.updated_at,
          }),
          "unchanged",
        );
      }
      assert.deepEqual(await snapshot(), state);
    },
  );

  await t.test(
    "duas sessões na mesma ficha e reenvio com versão antiga não duplicam nem regravam",
    async () => {
      const request = await project();
      assert.equal(await race(first, second, request, request), "unchanged");
      const state = await snapshot();
      const [owner] = state.owners.filter((o) => o.core_owner_id === request.core);
      assert.equal(state.projects.find((p) => p.id === request.id).owner_id, owner.id);
      assert.equal(await rpc(first, request), "unchanged");
      assert.deepEqual(await snapshot(), state);
    },
  );

  await t.test(
    "cadastro anterior com parte compatível só recebe o vínculo pela ficha",
    async () => {
      const valid = await project({ core: oldCore });
      await db`insert into implementation_owners values (${valid.id},${old},'proprietario')`;
      const expected = await snapshot();
      assert.equal(await rpc(first, { ...valid, local: old }), "linked");
      const state = await snapshot();
      const actual = state.projects.find((p) => p.id === valid.id);
      const changed = expected.projects.find((p) => p.id === valid.id);
      Object.assign(changed, {
        owner_id: old,
        core_owner_id: oldCore,
        updated_at: actual.updated_at,
      });
      assert.deepEqual(state, expected);
    },
  );

  await t.test(
    "divergência, parte incompatível, versão vencida e cadastro inativo exigem revisão",
    async () => {
      const inactive = uuid();
      await db`insert into owner_records(name,core_owner_id,lifecycle_status) values ('Arquivo',${inactive},'inativo')`;
      const conflict = await project({ core: oldCore });
      await db`insert into implementation_owners values (${conflict.id},${old},'coproprietario')`;
      const cases = [
        await project({ owner: old }),
        await project({ external: oldCore }),
        await project({ core: inactive }),
        { ...conflict, local: old },
        { ...(await project()), version: "2000-01-01" },
        { ...(await project()), property: uuid() },
        { ...(await project()), name: " " },
        { ...(await project({ core: oldCore })), local: uuid() },
      ];
      const before = await snapshot();
      for (const request of cases) assert.equal(await rpc(first, request), "review");
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test(
    "conta, convite por ficha ou convite por titular impedem ampliar acesso",
    async () => {
      const invited = await project(),
        target = await project({ core: oldCore });
      await db`insert into owner_portal_invitations(implementation_id) values (${invited.id})`;
      await db`insert into owner_portal_invitations(implementation_id, owner_id) values (${uuid()}, ${old})`;
      const before = await snapshot();
      for (const request of [invited, { ...target, local: old }]) {
        assert.equal(await rpc(first, { ...request, preview: true }), "review");
        assert.equal(await rpc(first, request), "review");
      }
      assert.deepEqual(await snapshot(), before);
      const [{ id, core_owner_id: core }] = await db`insert into owner_records(name,core_owner_id)
      values ('Conta',gen_random_uuid()) returning id, core_owner_id`;
      await db`insert into owner_portal_accounts values (${id})`;
      const request = await project({ core });
      const withAccount = await snapshot();
      assert.equal(await rpc(first, { ...request, local: id }), "review");
      assert.deepEqual(await snapshot(), withAccount);
    },
  );

  await t.test(
    "completar o UUID não pode ativar a fase operacional nem beneficiar conta ou convite",
    async () => {
      const activated = await project();
      await db`update implementation_projects set status='ativo' where id=${activated.id}`;
      const [active] =
        await db`select updated_at::text as version from implementation_projects where id=${activated.id}`;
      const [{ id, core_owner_id: core }] = await db`insert into owner_records(name,core_owner_id)
      values ('Fase',gen_random_uuid()) returning id,core_owner_id`;
      const existing = await project({ owner: id, core });
      await db`insert into owner_portal_accounts values (${id})`;
      const invited = await project({ owner: old, core: oldCore });
      const before = await snapshot();
      for (const request of [
        { ...activated, ...active },
        { ...existing, local: id },
        { ...invited, local: old },
      ]) {
        for (const preview of [true, false])
          assert.equal(await rpc(first, { ...request, preview }), "review");
      }
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test(
    "falha ou veto do UPDATE desfaz a criação sem perder fichas já concluídas",
    async () => {
      for (const [trigger, code] of [
        ["ROLLBACK", "23514"],
        ["VETO", "40001"],
      ]) {
        const request = await project({ code: trigger });
        const before = await snapshot();
        await assert.rejects(rpc(first, request), { code });
        assert.deepEqual(await snapshot(), before);
      }
      const { owners } = await snapshot();
      for (const oldRow of original.owners)
        assert.deepEqual(
          owners.find((o) => o.id === oldRow.id),
          oldRow,
        );
    },
  );
});
