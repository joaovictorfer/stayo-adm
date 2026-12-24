// Na raiz do Admin, com PostgreSQL 15+ e pgcrypto:
// PATH="$(pg_config --bindir):$PATH" node tests/sql/portal-owner-key.mjs
// Cluster temporário novo, apenas loopback com senha descartável, sem usar DATABASE_URL.
import { strict as assert } from "node:assert";
import { randomUUID, randomInt } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import postgres from "postgres";

const dir = mkdtempSync("/tmp/stayo-owner-index-");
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
const install = async (script = "docs/proposals/portal-pilot/owner-key.sql") => {
  const tx = await sql.reserve();
  try {
    await tx.unsafe(readFileSync(script, "utf8"));
  } catch (err) {
    await tx.unsafe("rollback");
    throw err;
  } finally {
    tx.release();
  }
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
  const subject = randomUUID();
  await sql`insert into owner_records(name,core_owner_id) values ('A',${subject}),('B',${subject}),('C',null),('D',null)`;
  const rows = () => sql`select * from owner_records order by id`;
  const before = await rows();
  await assert.rejects(install(), /Identidade oficial repetida/);
  assert.deepEqual(await rows(), before);
  await sql`update owner_records set core_owner_id=null where name='B'`;
  await sql`create index owner_records_core_owner_v1_unique on owner_records(name)`;
  await assert.rejects(install(), /objeto anterior/);
  await sql`drop index owner_records_core_owner_v1_unique`;
  await sql`create unique index other_key on owner_records(core_owner_id) where name='D'`;
  await assert.rejects(install(), /objeto anterior/);
  await sql`drop index other_key`;
  await sql.begin(async (tx) => {
    await tx`lock table owner_records in row exclusive mode`;
    await assert.rejects(install(), { code: "55P03" });
    const [check] =
      await tx`select to_regclass('public.owner_records_core_owner_v1_unique') is null as missing`;
    assert.equal(check.missing, true);
  });
  const unchanged = await rows();
  await install();
  assert.deepEqual(await rows(), unchanged);
  await assert.rejects(install(), /objeto anterior/);
  await sql`insert into owner_records(name) values ('E'),('F')`;
  await assert.rejects(sql`update owner_records set core_owner_id=${subject} where name='B'`, {
    code: "23505",
  });
  const shared = randomUUID();
  const writes = await Promise.allSettled(
    ["C", "D"].map((n) => sql`update owner_records set core_owner_id=${shared} where name=${n}`),
  );
  assert.equal(writes.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(writes.find((r) => r.status === "rejected")?.reason.code, "23505");
  const [facts] =
    await sql`select i.indisunique and i.indisvalid and i.indisready and i.indimmediate as ready,
    not exists(select from pg_proc where proname='import_owner_v1') as no_import
    from pg_index i where indexrelid='public.owner_records_core_owner_v1_unique'::regclass`;
  assert.equal(facts.ready, true);
  assert.equal(facts.no_import, true);
  console.log("OK · conflitos prévios, concorrência, preservação de linhas, nulos, sem importação");
  // Opcional. Fornecer checkout do Admin na revisão da PR #54 indicada no README.
  if (process.argv[2]) {
    for (const file of [
      "0096_property_operational_classification",
      "0097_preserve_unclassified_property_records",
      "0082_migration",
    ]) {
      await sql.unsafe(readFileSync(`drizzle/migrations/${file}.sql`, "utf8"));
    }
    // A instalação agora valida também as FKs das partes locais. O modelo
    // vem do mesmo checkout revisado do calendário, sem migração ou carga real.
    const { partiesFixture } = await import(
      pathToFileURL(join(process.argv[2], "tests/sql/owner-calendar-participants.mjs")).href
    );
    await sql.unsafe(partiesFixture);
    const beforeAccess = await rows();
    await install(join(process.argv[2], "docs/proposals/owner-calendar/access.sql"));
    const [info] = await sql`select owner_calendar_private.keys_ready() as ready,
      owner_calendar_private.parties_ready() as parties,
      (select count(*) from owner_calendar_private.owner_access_sessions) as sessions,
      (select count(*) from owner_calendar_private.owner_access_links) as links`;
    assert.equal(info.ready, true);
    assert.equal(info.parties, true);
    assert.equal(Number(info.sessions), 0);
    assert.deepEqual(await rows(), beforeAccess);
    assert.equal(Number(info.links), 0);
    console.log("OK · chave aceita pela #54, nenhum acesso emitido");
  }
} finally {
  await sql.end({ timeout: 1 });
  if (running) run("pg_ctl", "-m", "immediate", "-w", "stop");
  if (!running && existsSync(join(dir, "db.log")))
    console.error(readFileSync(join(dir, "db.log"), "utf8"));
  rmSync(dir, { recursive: true, force: true });
}
