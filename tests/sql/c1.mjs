// Run as a non-root user with PostgreSQL 17 + pgcrypto on PATH: node tests/sql/c1.mjs
// No connection string, inherited PG settings, remote host, API or external storage.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import postgres from "postgres";
import { seedLegacyWorkspaces, privacy } from "./c1-privacy.mjs";
import { checkExports } from "./c1-exports.mjs";
import { checkSettledMonth } from "./c1-paid.mjs";
import { checkMatrix } from "./c1-matrix.mjs";
import { testOwners } from "./c1-owners.mjs";
import { checkAtomic } from "./c1-atomic.mjs";
import { checkTransitions } from "./c1-transitions.mjs";

async function loopbackPort() {
  const srv = createServer();
  await new Promise((resolve, reject) => srv.once("error", reject).listen(0, "127.0.0.1", resolve));
  const port = srv.address().port;
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");
function migration(path, id, stopAt) {
  const files = readdirSync(join(root, path)).filter(
    (f) => f.startsWith(id + "_") && f.endsWith(".sql"),
  );
  assert.equal(files.length, 1, id);
  const body = read(join(path, files[0]));
  if (!stopAt) return body;
  assert.ok(body.includes(stopAt), `Missing stop marker in ${id}`);
  return body.slice(0, body.indexOf(stopAt));
}

export async function fixture(db, { job = false } = {}) {
  const [bootstrap, dependencies, rows] = read("tests/sql/c1-fixture.sql").split(/^-- @\w+$/m);
  const run = (body) => db.unsafe(body).simple();
  await run(bootstrap);
  for (const id of ["0001", "0002", "0004", "0006", "0009", "0010", "0013", "0014", "0015"]) {
    await run(migration("supabase/migrations", id));
  }
  await run(dependencies);
  // 0020: role guard. 0094: through the history RPC, without the supply trigger. 0100: DDL only.
  const stops = {
    "0020": "REVOKE EXECUTE",
    "0094": "CREATE OR REPLACE FUNCTION public.capture_supply_history",
    "0100": "INSERT INTO public.op_checklist_templates",
  };
  const required = [
    7, 8, 9, 20, 70, 71, 75, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 94, 96, 97, 98, 99, 100, 101,
    102, 103, 104, 105, 106, 109, 110, 112, 113,
  ];
  for (const n of required) {
    const id = String(n).padStart(4, "0");
    await run(migration("drizzle/migrations", id, stops[id]));
  }
  await run(job ? rows.split("-- Variações adversas")[0] : rows);
}

// A synthetic post-reconciliation state is assembled exclusively inside the
// disposable cluster. There is no production reconciliation command in C1.2.
// Never commit an interval with the operational or external guard lifted.
export async function reconcileFixture(db) {
  assert.ok(temporaryClusters.has(db), "Expected the isolated test cluster");
  await db.begin(async (tx) => {
    const [control] =
      await tx`select active,resume_pending,external_hold from c1.control where singleton for update`;
    assert.ok(control.external_hold && control.active !== control.resume_pending);
    await tx`update c1.control set active=false,resume_pending=false,external_hold=false`;
    await tx`update implementation_projects set core_property_id=null where id in (fixture_id('a'),fixture_id('d'))`;
    await tx`update implementation_projects p set core_property_id=t.official from c1.targets() t where p.id=t.id`;
    const changed = await tx`update payout_reservations set implementation_id=case
      when implementation_id=fixture_id('a') then fixture_id('d') else fixture_id('a') end
      where central_reservation_id in (select fixture_id('central'||n) from generate_series(1,7) n)`;
    assert.equal(changed.count, 7);
    // Let the existing cleaning trigger preserve task IDs and follow the reservation.
    await tx`update c1.control set active=${control.active},
      resume_pending=${control.resume_pending},external_hold=true`;
    const [after] = await tx`select baseline=c1.continuity() as intact from c1.control`;
    assert.equal(after.intact, true);
  });
}

const temporaryClusters = new WeakSet();
// Force a late DDL conflict in a disposable cluster and prove the entire
// proposal rolls back, including the replacement functions and the trigger set.
async function checkInstallationRollback(db, installer, proposal) {
  assert.ok(temporaryClusters.has(db));
  const catalog = async () => {
    const reports = await installer.unsafe(read("docs/proposals/c1/preflight-admin.sql")).simple();
    return reports.slice(3).map((rows) => Array.from(rows));
  };
  const [functions, tables] = await catalog();
  assert.equal(tables.length, 33);
  assert.ok(tables.every((r) => r.present));
  // The sentinel policy is local to the test and never present in the approved file.
  await installer`create policy c1_storage_delete on storage.objects as restrictive for delete using(false)`;
  try {
    await assert.rejects(installer.unsafe(proposal).simple(), {
      code: "42710",
      message: /c1_storage_delete/,
    });
  } finally {
    await installer`rollback`;
    await installer`drop policy c1_storage_delete on storage.objects`;
  }
  const [restored] = await installer`select to_regnamespace('c1') is null as no_schema,
    to_regprocedure('public.c1_review_scope()') is null as no_rpc,
    exists(select from pg_proc where proname='import_owner_v1' and pronamespace='public'::regnamespace) as independent_import`;
  assert.deepEqual(restored, { no_schema: true, no_rpc: true, independent_import: true });
  assert.deepEqual(await catalog(), [functions, tables]);
  console.log(
    "ok - late DDL error rolled back, original definitions and independent import preserved",
  );
}

async function runSuite(db) {
  await fixture(db);
  await seedLegacyWorkspaces(db);
  const [identity] = await db.unsafe(read("docs/proposals/c1/preflight-admin.sql")).simple();
  assert.equal(identity.filter((r) => r.blocked && r.matches_report).length, 2);
  assert.equal(Number(identity[0].linked), 22);
  assert.equal(Number(identity[0].identified), 2);
  assert.equal(identity.find((p) => p.code === "IMP-00007").status, "prospect");
  assert.equal(identity.find((p) => p.code === "IMP-00007").candidate, false);
  assert.equal(identity.find((p) => p.code === "IMP-00024").core_property_id, null);
  assert.equal(Number(identity[0].eligible), 21);
  assert.equal(Number(identity[0].remaining), 19);
  assert.equal((await db`select count(*)::int as n from op_tasks`)[0].n, 5);
  await access(db, false, "b", false);
  const original = await snapshot(db);
  const installer = await db.reserve();
  try {
    await installer.unsafe(read("docs/proposals/owner-import-v1.sql")).simple();
    const proposal = read("docs/proposals/c1/containment.sql");
    await checkInstallationRollback(db, installer, proposal);
    await installer.unsafe(proposal).simple();
  } finally {
    installer.release();
  }
  assert.deepEqual(await snapshot(db), original);
  await testOwners(db, { as, flip });
  await checkAtomic(db, { as, flip });
  await checkMatrix(db);
  await activateWithWriter(db, true);
  await checks(db);
  const afterInstall = read("docs/proposals/c1/monitor-admin.sql").split("-- Exclusivamente")[1];
  const [[state]] = await db.unsafe("-- Exclusivamente" + afterInstall).simple();
  assert.equal(state.active, false);
  assert.equal(state.resume_pending, false);
  assert.equal(state.external_hold, true);
  assert.equal(state.effective_write_hold, false);
  assert.equal(state.scope_version.revision, 3);
  assert.equal(state.matches_baseline, true);
  assert.equal(Number(state.pending_operations), 0);
  assert.equal(Number(state.enabled_guards), 96);
  assert.equal(Number(state.restrictive_policies), 9);
}

export async function isolated(run = runSuite) {
  assert.notEqual(process.getuid(), 0, "Run initdb as a non-root user");
  for (const key of Object.keys(process.env)) if (key.startsWith("PG")) delete process.env[key];
  const port = await loopbackPort();
  const dir = mkdtempSync("/tmp/stayo-c1-");
  const data = join(dir, "data");
  const password = randomBytes(32).toString("hex");
  const file = join(dir, "password");
  const options = {
    env: { PATH: process.env.PATH, LC_ALL: "C" },
    stdio: ["ignore", "ignore", "inherit"],
  };
  const ctl = (...args) => execFileSync("pg_ctl", ["-D", data, "-w", ...args], options);
  let db;
  let running = false;
  try {
    writeFileSync(file, password + "\n", { mode: 0o600 });
    execFileSync(
      "initdb",
      [
        "-D",
        data,
        "--no-sync",
        "--auth=scram-sha-256",
        "--pwfile=" + file,
        "-U",
        "postgres",
        "--no-locale",
        "--encoding=UTF8",
      ],
      options,
    );
    unlinkSync(file);
    try {
      ctl(
        "-l",
        join(dir, "log"),
        "-o",
        `-h 127.0.0.1 -p ${port} -k '' -c statement_timeout=10000`,
        "start",
      );
    } catch (e) {
      console.error(readFileSync(join(dir, "log"), "utf8"));
      throw e;
    }
    running = true;
    db = postgres({
      host: "127.0.0.1",
      port,
      password,
      user: "postgres",
      database: "postgres",
      ssl: false,
      max: 5,
      onnotice: () => {},
      connect_timeout: 5,
    });
    const [instance] = await db`select current_setting('data_directory') as dir,
       current_setting('listen_addresses') as host, current_setting('server_version') as version`;
    assert.equal(instance.dir, data);
    assert.equal(instance.host, "127.0.0.1");
    console.log("Isolated PostgreSQL", instance.version);
    temporaryClusters.add(db);
    await run(db, () => readFileSync(join(dir, "log"), "utf8"));
  } finally {
    try {
      temporaryClusters.delete(db);
      if (db) await db.end({ timeout: 1 });
    } finally {
      if (running) ctl("-m", "immediate", "stop");
      rmSync(dir, { recursive: true });
    }
  }
}

async function as(db, profile, operation, mode = "") {
  return db.begin(mode, async (tx) => {
    const role = ["anon", "service_role"].includes(profile) ? profile : "authenticated";
    await tx`set local role ${tx(role)}`;
    if (role === "authenticated") {
      await tx`select set_config('request.jwt.claim.sub', fixture_id(${profile})::text, true)`;
    }
    return operation(tx);
  });
}

function blocked(db, profile, query) {
  return assert.rejects(
    as(db, profile, (tx) => tx.unsafe(query)),
    {
      code: "42501",
      message: /Vínculo em revisão/i,
    },
    `${profile} → ${query}`,
  );
}

const scope = async (tx) => (await tx`select public.c1_review_scope() as scope`)[0].scope;
const externalScope = async (tx) => (await tx`select public.c1_external_scope() as scope`)[0].scope;
const flip = (tx, active) =>
  tx`select c1.set_active(${active}, 'Validação C1 em banco sintético isolado', c1.scope_version())`;
const resume = (tx) => tx`select c1.resume('Retomada C1 em teste isolado',c1.scope_version())`;
const manual = `insert into payout_reservations(implementation_id,channel,guest_name,checkin_date,checkout_date)
 values(fixture_id('a'),'direta','Teste',current_date,current_date+1)`;
const upload = `select public.c1_begin_upload('receipt',id) as lease from payout_payment_requests`;
const finalize = `select admin_finalize_payout(id,100,current_date,implementation_id::text||'/'||id::text||'/receipt',
 'synthetic.pdf','application/pdf',100) from payout_payment_requests`;
const publish = `select admin_publish_owner_workspace_v12(fixture_id('a'),repeat('f',64),
  jsonb_build_object('implementationId',fixture_id('a'),'months','[]'::jsonb,'history','[]'::jsonb))`;
async function snapshot(db) {
  // Compare complete rows, including audit-relevant fields, before and after protection.
  const tables = [
    "implementation_projects",
    "implementation_owners",
    "implementation_contract_conditions",
    "owner_records",
    "owner_portal_accounts",
    "owner_workspace_links",
    "owner_portal_invitations",
    "payout_reservations",
    "payout_reservation_adjustments",
    "property_expenses",
    "payout_payment_requests",
    "payout_transfers",
    "op_tasks",
    "op_task_team",
    "op_task_checklist",
    "op_expenses",
    "op_reservation_preparation",
    "initial_charges",
    "stayo_charges",
    "stayo_charge_payments",
    "storage.objects",
    "attachments",
    "property_history_cases",
    "property_history_events",
    "implementation_inspections",
    "owner_tasks",
  ];
  const result = {};
  for (const table of tables) {
    const [r] = await db`select count(*)::int as n,
        md5(jsonb_agg(to_jsonb(t) order by to_jsonb(t))::text) as digest from ${db(table)} t`;
    result[table] = r;
  }
  return result;
}

// The role that opened the transaction must finish or roll back before activation commits.
// Verify the Postgres lock graph, not elapsed time.
async function activateWithWriter(db, commitNewVersion = false) {
  const writer = await db.reserve();
  const control = await db.reserve();
  let activation;
  try {
    await writer`begin`;
    await writer`set local role service_role`;
    if (commitNewVersion) {
      // This writer commits a new project version during the wait, after approval.
      await writer`update implementation_projects set status=status where id=fixture_id('a')`;
    } else {
      await writer`update payout_reservations set gross_cents=1 where id=fixture_id('res1')`;
    }
    const [{ pid }] = await control`select pg_backend_pid() as pid`;
    activation = flip(control, true).then(
      () => null,
      (e) => e,
    );
    let waiting = false;
    for (let i = 0; i < 100 && !waiting; i++) {
      [{ waiting }] =
        await writer`select pg_backend_pid()=any(pg_blocking_pids(${pid}::int)) as waiting`;
      if (!waiting) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(waiting, "Activation must drain the earlier write");
    if (commitNewVersion) {
      await writer`commit`;
      const error = await activation;
      assert.equal(error?.code, "40001");
      assert.match(error.message, /Versão C1 divergente/);
      assert.equal((await control`select c1.is_active() as held`)[0].held, false);
      console.log("ok - stale approval rejected after concurrent project commit");
    } else {
      await writer`rollback`;
      assert.equal(await activation, null);
    }
  } finally {
    await writer`rollback`;
    await activation;
    writer.release();
    control.release();
  }
}

async function access(db, active, ordinary = "b", installed = true) {
  const [links] = await as(
    db,
    "anon",
    (tx) => tx`select
    owner_workspace_resolve(repeat('a',64)) is not null as restricted,
    owner_workspace_resolve(repeat(${ordinary},64)) is not null as ordinary`,
    "read only",
  );
  assert.deepEqual(links, { restricted: !installed, ordinary: !installed });
  const charge = as(
    db,
    "anon",
    (tx) => tx`select public_stayo_charge(repeat('c',64)) is not null as visible`,
    "read only",
  );
  if (installed) await assert.rejects(charge, { code: "42501" });
  else assert.equal((await charge)[0].visible, true);
  if (installed) {
    const [allowed] = await as(
      db,
      "second-account",
      (tx) => tx`select owner_workspace_for_account_v12(fixture_id('ok1')) is not null as ordinary`,
    );
    assert.equal(allowed.ordinary, true);
  }
  const [account] = await as(
    db,
    "owner",
    (tx) => tx`select
    owner_workspace_for_account(fixture_id('a')) is not null as restricted,
    owner_workspace_for_account(fixture_id('ok1')) is not null as ordinary,
    exists(select from implementation_projects where id=fixture_id('a')) as can_see_project,
    exists(select from owner_tasks where implementation_id=fixture_id('a')) as task,
    exists(select from attachments where implementation_id=fixture_id('a')) as attachment,
    exists(select from storage.objects where bucket_id='owner-attachments') as object,
    exists(select from initial_charges where implementation_id=fixture_id('a')) as can_see_charge`,
    "read only",
  );
  assert.deepEqual(account, {
    restricted: !active,
    ordinary: !installed,
    task: !active,
    attachment: !active,
    object: !active,
    can_see_project: !active,
    can_see_charge: !active,
  });
}

async function permissions(db) {
  for (const profile of [
    "super_admin",
    "admin",
    "operations",
    "finance",
    "commercial",
    "viewer",
    "inactive",
    "no_profile",
    "owner",
    "anon",
    "service_role",
  ]) {
    await assert.rejects(
      as(db, profile, (tx) => flip(tx, false)),
      { code: "42501" },
    );
    const canWrite = ["super_admin", "admin", "operations", "finance", "service_role"].includes(
      profile,
    );
    if (canWrite) {
      await blocked(db, profile, manual);
      await blocked(db, profile, "delete from payout_reservations where id=fixture_id('res3')");
      const [row] = await as(
        db,
        profile,
        (tx) => tx`select count(*)::int as n from payout_reservations`,
        "read only",
      );
      assert.equal(row.n, 7);
    } else {
      await assert.rejects(
        as(db, profile, (tx) => tx.unsafe(manual)),
        { code: "42501" },
      );
    }
    if (["super_admin", "admin", "operations", "commercial", "service_role"].includes(profile)) {
      await blocked(
        db,
        profile,
        "update implementation_projects set core_property_id=null where id=fixture_id('a')",
      );
      await blocked(
        db,
        profile,
        "update implementation_projects set owner_id=null where id=fixture_id('d')",
      );
    }
    await assert.rejects(as(db, profile, resume), { code: "42501" });
    if (profile !== "service_role")
      await assert.rejects(as(db, profile, externalScope), { code: "42501" });
  }
}

async function writes(db) {
  const checks = [
    "truncate table property_expenses",
    "update implementation_inspections set implementation_id=fixture_id('ok1') where id=fixture_id('inspection')",
    "delete from implementation_inspections where id=fixture_id('inspection')",
    "insert into property_history_events(case_id,request_id,revision,occurred_at,status) values(fixture_id('case'),gen_random_uuid(),1,now(),'aberta')",
    // Independent Core and local keys, both OLD and NEW rows.
    ...["core-a", "core-d"].map(
      (k) =>
        `update implementation_projects set core_property_id=fixture_id('${k}') where id=fixture_id('ok1')`,
    ),
    "update owner_records set core_owner_id=fixture_id('candidate') where id=fixture_id('person')",
    "insert into implementation_owners values(fixture_id('d'),fixture_id('second'))",
    "insert into owner_portal_invitations(implementation_id,token_hash,expires_at) values(fixture_id('a'),repeat('f',64),now()+interval '1 day')",
    "update implementation_contract_conditions set administration_fee=35 where implementation_id=fixture_id('d')",
    "update owner_payout_accounts set account_holder='Teste' where implementation_id=fixture_id('a')",
    // A request labelled as an unrelated property must not steal a globally keyed row.
    "update payout_reservations set implementation_id=fixture_id('ok1'),gross_cents=1 where central_reservation_id=fixture_id('central2')",
    `insert into payout_reservations(implementation_id,channel,guest_name,checkin_date,checkout_date,central_reservation_id)
       values(fixture_id('ok1'),'direta','Teste',current_date,current_date+1,fixture_id('central1'))
       on conflict(central_reservation_id) do update set implementation_id=excluded.implementation_id`,
    "update payout_reservations set central_reservation_id=null where id=fixture_id('res4')",
    "delete from payout_reservations where central_reservation_id=fixture_id('central1')",
    "update op_tasks set implementation_id=null where payout_reservation_id=fixture_id('res4')",
    "insert into op_tasks(title,due_date,implementation_id) values('Teste',current_date,fixture_id('d'))",
    "insert into op_tasks(title,due_date,implementation_id,payout_reservation_id) values('Teste',current_date,fixture_id('ok1'),fixture_id('res1'))",
    "insert into op_task_team(task_id,staff_id) select id,fixture_id('staff') from op_tasks limit 1",
    "insert into op_task_checklist(task_id,label) select id,'Teste' from op_tasks limit 1",
    "insert into op_expenses(task_id,implementation_id,description,amount) select id,fixture_id('ok1'),'Teste',1 from op_tasks limit 1",
    "delete from property_expenses where implementation_id=fixture_id('a')",
    "update property_expenses set implementation_id=fixture_id('ok1') where implementation_id=fixture_id('d')",
    `insert into property_expenses(implementation_id,occurred_on,category,description,amount_cents)
      values(fixture_id('ok7'),current_date,'implantacao','Teste',100),
            (fixture_id('a'),current_date,'implantacao','Teste',100)`,
    "update payout_payment_requests set expires_at=now()",
    "insert into payout_transfers(implementation_id,competence,paid_on,amount_cents) values(fixture_id('d'),'2026-12',current_date,10)",
    "insert into stayo_charge_payments(charge_id,method,amount_cents) values(fixture_id('charge'),'pix',100)",
    "update initial_charges set status='paid'",
    "update owner_workspace_links set snapshot='{}' where implementation_id=fixture_id('a')",
    upload,
    "select c1_begin_upload('charge',fixture_id('charge'))",
    "select c1_begin_upload('project',fixture_id('d'))",
  ];
  for (const sql of checks) await blocked(db, "service_role", sql);

  for (const sql of [
    "select admin_adjust_payout_amounts(fixture_id('res3'),'{\"gross\":4}','{\"gross\":4}','Teste C1')",
    "select admin_prepare_payout(implementation_id,competence) from payout_payment_requests",
    finalize,
    publish,
    `select admin_publish_owner_workspace_v12(fixture_id('ok1'),repeat('f',64),jsonb_build_object(
      'implementationId',fixture_id('ok1'),'months','[]'::jsonb,
      'history',jsonb_build_array(jsonb_build_object('id',fixture_id('history-a')))))`,
    `select admin_publish_owner_workspace_v12(fixture_id('ok1'),repeat('f',64),jsonb_build_object(
       'implementationId',fixture_id('ok1'),'months',jsonb_build_array(
         jsonb_build_object('reservations',jsonb_build_array(jsonb_build_object('id',fixture_id('res1'))))),
       'history','[]'::jsonb))`,
  ])
    await blocked(db, "finance", sql);

  await assert.rejects(
    as(
      db,
      "owner",
      (tx) => tx`select owner_workspace_guest_document(repeat('a',64),fixture_id('res3'))`,
    ),
    /Acesso negado/,
  );
  await assert.rejects(
    as(
      db,
      "operations",
      (tx) => tx`insert into storage.objects(bucket_id,name)
      select 'op-task-photos',id::text||'/item/photo' from op_tasks limit 1`,
    ),
    { code: "42501" },
  );
  await assert.rejects(
    as(
      db,
      "finance",
      (tx) => tx`insert into storage.objects(bucket_id,name)
      values('op-task-photos','expenses/'||fixture_id('d')::text||'/file')`,
    ),
    { code: "42501" },
  );
  await blocked(
    db,
    "admin",
    `select admin_record_property_history(jsonb_build_object(
    'request_id',gen_random_uuid(),'implementation_id',fixture_id('a'),'case_id',fixture_id('case'),
    'status','aberta','occurred_at',now(),'revision',0))`,
  );
  await assert.rejects(
    as(
      db,
      "admin",
      (tx) => tx`insert into storage.objects(bucket_id,name) values
    ('owner-attachments',fixture_id('second')::text||'/'||fixture_id('a')::text||'/test')`,
    ),
    { code: "42501" },
  );
  for (const statement of ["delete from", "update"]) {
    const result = await as(db, "admin", (tx) =>
      tx.unsafe(
        statement +
          " storage.objects " +
          (statement === "update" ? "set metadata='{}' " : "") +
          "where bucket_id='owner-attachments' returning name",
      ),
    );
    assert.equal(result.length, 0);
  }
  await assert.rejects(
    as(
      db,
      "admin",
      (tx) => tx`insert into storage.objects(bucket_id,name) values
    ('owner-attachments',fixture_id('person')::text||'/'||fixture_id('a')::text||'/test')`,
    ),
    { code: "42501" },
  );
  await blocked(
    db,
    "operations",
    "select admin_schedule_cleaning(id,due_date) from op_tasks limit 1",
  );
  await blocked(
    db,
    "operations",
    "select admin_toggle_reservation_preparation(fixture_id('res3'),'limpeza',true,false)",
  );
}

// Local IDs and Core UUIDs remain independently detectable, but the
// administrator cannot enable the guard for more than two exact identities.
async function independentKeys(db) {
  for (const extras of [1, 2]) {
    await assert.rejects(
      db.begin(async (tx) => {
        await tx`update implementation_projects set core_property_id=null where id=fixture_id('a')`;
        if (extras === 2)
          await tx`update implementation_projects set core_property_id=null where id=fixture_id('d')`;
        await tx`update implementation_projects set core_property_id=fixture_id('core-d') where id=fixture_id('ok2')`;
        if (extras === 2)
          await tx`update implementation_projects set core_property_id=fixture_id('core-a') where id=fixture_id('ok3')`;
        const [found] = await tx`select array_agg(id order by id) as ids,
        (select array_agg(id order by id) from implementation_projects
         where id in (fixture_id('a'),fixture_id('d'),fixture_id('ok2')) or
               (${extras === 2} and id=fixture_id('ok3'))) as expected
        from unnest(c1.projects()) as x(id)`;
        assert.equal(found.ids.length, 2 + extras);
        assert.deepEqual(found.ids, found.expected);
        await flip(tx, true);
      }),
      { code: "55000", message: /Escopo C1 divergente/ },
    );
  }
  for (const change of [
    "code='IMP-99999'",
    "operational_status='implantacao'",
    "status='em_implantacao'",
    "core_property_id=null",
  ]) {
    await assert.rejects(
      db.begin(async (tx) => {
        await tx.unsafe(
          "update implementation_projects set " + change + " where id=fixture_id('a')",
        );
        await flip(tx, true);
      }),
      { code: "55000", message: /Escopo C1 divergente/ },
    );
  }
  await assert.rejects(
    db.begin(async (tx) => {
      const [approved] = await tx`select c1.scope_version() as expected`;
      await tx`update implementation_projects set status=status where id=fixture_id('d')`;
      await tx`select c1.set_active(true,'C1 versão superada',${tx.json(approved.expected)})`;
    }),
    { code: "40001", message: /Versão C1 divergente/ },
  );
  await assert.rejects(db`select c1.set_active(true,'C1 sem versão',null)`, { code: "22023" });
  assert.equal((await db`select count(*)::int as n from c1.changes`)[0].n, 0);
  await assert.rejects(
    db.begin(async (tx) => {
      await tx`insert into owner_portal_invitations(implementation_id,token_hash,expires_at)
       values(fixture_id('d'),repeat('e',64),now()+interval '1 day')`;
      await flip(tx, true);
    }),
    { code: "55000" },
  );
}

async function checks(db) {
  const initial = await snapshot(db);
  assert.equal(initial.payout_reservations.n, 7);
  assert.equal(initial.property_expenses.n, 2);
  assert.equal(initial.payout_payment_requests.n, 1);
  assert.equal(initial.payout_transfers.n, 0);
  assert.equal(initial.op_task_team.n + initial.op_task_checklist.n, 0);
  const [cleanings] =
    await db`select count(*) filter(where extract(month from due_date)=12)::int as dec,
   count(*) filter(where extract(month from due_date)=1)::int as jan from op_tasks where status='pendente'`;
  assert.deepEqual(cleanings, { dec: 2, jan: 3 });
  assert.equal((await as(db, "admin", scope, "read only")).active, false);
  await access(db, false);
  console.log(
    "ok 1 - starting state, selected repository RLS/RPCs, 7 reservations, 5 tasks and 2 expenses",
  );

  assert.equal((await as(db, "service_role", externalScope)).active, false);
  await privacy(db, as, false);
  await checkExports(db, as, false);
  await independentKeys(db);
  await checkSettledMonth(db, as);
  await assert.rejects(
    db.begin(async (tx) => {
      await tx`insert into storage.objects(bucket_id,name) values ('owner-attachments',fixture_id('person')::text||'/orphan')`;
      await flip(tx, true);
    }),
    { code: "55000" },
  );
  await db.begin(async (tx) => {
    const [{ lease }] = await tx`select c1_begin_upload('vf',null) as lease`;
    assert.ok(lease);
    await tx`select c1_end_upload(${lease})`;
  });
  // A person-only attachment or task must stop activation, without revoking anything.
  for (const table of ["owner_tasks", "attachments"]) {
    await assert.rejects(
      db.begin(async (tx) => {
        const rows =
          await tx`update ${tx(table)} set implementation_id=null where owner_id=fixture_id('person')`;
        assert.equal(rows.count, 1);
        await flip(tx, true);
      }),
      { code: "55000", message: /sem ficha de origem/i },
    );
  }
  assert.deepEqual(await snapshot(db), initial);
  const [{ lease }] = await as(db, "service_role", (tx) => tx.unsafe(upload));
  assert.ok(lease);
  await assert.rejects(flip(db, true), { code: "55000" });
  await assert.rejects(
    as(db, "admin", (tx) => tx`select c1_end_upload(${lease}::uuid)`),
    { code: "42501" },
  );
  await as(db, "service_role", (tx) => tx`select c1_end_upload(${lease}::uuid)`);
  assert.equal((await as(db, "admin", scope)).active, false);
  console.log("ok 2 - independent IDs, legacy invitation and upload hold, service-only release");

  // Both clients take a snapshot before the activation transaction commits.
  await assert.rejects(
    as(
      db,
      "service_role",
      async (stale) => {
        assert.equal((await scope(stale)).active, false);
        await assert.rejects(
          as(db, "admin", async (started) => {
            assert.equal((await scope(started)).active, false);
            await activateWithWriter(db);
            await started.unsafe(manual);
          }),
          { code: "42501", message: /Vínculo em revisão/i },
        );
        await stale.unsafe(manual);
      },
      "isolation level repeatable read",
    ),
    { code: "40001" },
  );
  console.log(
    "ok 3 - in-flight writer drained, old READ COMMITTED and REPEATABLE READ transactions rejected",
  );

  const s = await as(db, "service_role", scope, "read only");
  assert.equal(s.active, true);
  assert.deepEqual(
    [
      s.implementation_ids.length,
      s.core_property_ids.length,
      s.reservation_ids.length,
      s.central_reservation_ids.length,
      s.task_ids.length,
    ],
    [2, 2, 7, 7, 5],
  );
  for (const actor of ["commercial", "viewer"]) {
    const reduced = await as(db, actor, scope, "read only");
    assert.equal(reduced.active, true);
    assert.deepEqual(reduced.implementation_ids, s.implementation_ids);
    assert.deepEqual(reduced.reservation_ids, []);
    assert.deepEqual(reduced.central_reservation_ids, []);
  }
  for (const actor of ["anon", "owner", "inactive", "no_profile"]) {
    await assert.rejects(as(db, actor, scope, "read only"), { code: "42501" });
  }
  await permissions(db);
  assert.equal((await as(db, "service_role", externalScope)).active, true);
  await privacy(db, as, true);
  await checkExports(db, as, true);
  await checkSettledMonth(db, as);
  console.log("ok 4 - six active profiles, inactive, no profile, account, anon and BYPASSRLS");
  await writes(db);
  await access(db, true);
  assert.deepEqual(await snapshot(db), initial);
  console.log(
    "ok 5 - direct, global, derived, payment, upload and publishing paths, unchanged row digests",
  );

  // IMP-00007 is linked but not operational. IMP-00024 remains unlinked.
  const affected = await as(
    db,
    "service_role",
    (tx) => tx`insert into payout_reservations
      (implementation_id,channel,guest_name,checkin_date,checkout_date)
      select id,'direta','Teste',current_date,current_date+2 from implementation_projects
      where operational_status='operacao' and core_property_id is not null
      and not (id=any(${s.implementation_ids}::uuid[]))
      returning implementation_id`,
  );
  assert.equal(affected.length, 19);
  const [kept] = await db`select
    exists(select from implementation_projects where code='IMP-00024' and core_property_id is null) as intact,
    exists(select from payout_reservations where implementation_id=fixture_id('prospect')) as prospect,
    exists(select from payout_reservations where implementation_id=fixture_id('a106')) as unlinked,
    (select count(*)::int from op_tasks) as tasks`;
  assert.deepEqual(kept, { intact: true, prospect: false, unlinked: false, tasks: 24 });
  await as(
    db,
    "finance",
    (tx) => tx`insert into storage.objects(bucket_id,name)
      values('op-task-photos','expenses/'||fixture_id('ok1')::text||'/file')`,
  );
  await as(
    db,
    "admin",
    (tx) => tx`insert into storage.objects(bucket_id,name) values
    ('owner-attachments',fixture_id('second')::text||'/'||fixture_id('ok1')::text||'/test')`,
  );
  const [other] = await as(
    db,
    "operations",
    (tx) =>
      tx`select admin_schedule_cleaning(id,due_date) from op_tasks where implementation_id=fixture_id('ok1')`,
  );
  assert.ok(other);
  const [published] = await as(
    db,
    "admin",
    (tx) => tx`select admin_publish_owner_workspace_v12(
      fixture_id('ok1'),repeat('d',64),jsonb_build_object(
      'implementationId',fixture_id('ok1'),'propertyName','Imóvel','situation','operacao','code','Imóvel',
      'publishedAt','2026-12-01T12:00:00Z','fee',20,'months',jsonb_build_array(
        jsonb_build_object('competence',to_char(checkin_date,'YYYY-MM'),'total',100,'ownerTotal',80,
          'airbnbReceived',0,'expenses',0,'transferred',0,'closingAmount',80,'balance',80,
          'reservations',jsonb_build_array(jsonb_build_object('id',id,'code','Reserva','channel','direta',
            'checkin',checkin_date,'checkout',checkout_date,'total',100,'stayo',20,'owner',80,
            'directReceipt',null,'directConfirmed',false)))),
       'history','[]'::jsonb)) as id from payout_reservations where implementation_id=fixture_id('ok1')`,
  );
  assert.ok(published.id);
  console.log(
    "ok 6 - 19/21 eligible projects processed, 19 routine creations, IMP-00007 prospect and IMP-00024 intact",
  );

  await access(db, true, "d");
  const before = await snapshot(db);
  await flip(db, false);
  const [off] = await db`select active,resume_pending,external_hold from c1.control`;
  assert.deepEqual(off, { active: false, resume_pending: true, external_hold: true });
  assert.equal((await as(db, "admin", scope)).active, true);
  await access(db, true, "d");
  assert.equal((await as(db, "service_role", externalScope)).active, true);
  await privacy(db, as, true);
  await checkExports(db, as, true);
  await blocked(db, "service_role", manual);
  await blocked(db, "finance", finalize);
  await assert.rejects(resume(db), { code: "55000", message: /Escopo C1 divergente/ });
  await assert.rejects(flip(db, true), { code: "55000" });
  assert.deepEqual(await snapshot(db), before);

  await reconcileFixture(db);
  await assert.rejects(
    db.begin(async (tx) => {
      // Simulate an incomplete future reconciliation without committing any intermediate state.
      await tx`update c1.control set resume_pending=false`;
      await tx`update payout_reservations set gross_cents=gross_cents+1 where id=fixture_id('res3')`;
      await tx`update c1.control set resume_pending=true`;
      await resume(tx);
    }),
    { code: "55000", message: /Continuidade C1 inconclusiva/ },
  );
  const reconciled = await snapshot(db);
  assert.deepEqual(reconciled.property_expenses, before.property_expenses);
  assert.deepEqual(reconciled.payout_payment_requests, before.payout_payment_requests);
  assert.deepEqual(reconciled.payout_transfers, before.payout_transfers);
  await resume(db);
  assert.equal((await as(db, "service_role", externalScope)).active, true);
  await privacy(db, as, true);
  await checkExports(db, as, true);
  assert.equal((await as(db, "admin", scope)).active, false);
  await access(db, true, "d");
  // The held context denies extraction before comparing any financial fingerprint.
  await blocked(db, "finance", finalize);
  await blocked(db, "service_role", "update payout_payment_requests set expires_at=now()");
  await blocked(db, "finance", publish);
  await blocked(db, "service_role", upload);
  await blocked(
    db,
    "admin",
    "update implementation_projects set core_property_id=null where id=fixture_id('a')",
  );
  assert.deepEqual(await snapshot(db), reconciled);
  const history =
    await db`select active,event,reason,changed_by,scope_version from c1.changes order by id`;
  assert.ok(
    history.every((event) => event.changed_by === "postgres" && event.reason.includes("C1")),
  );
  assert.deepEqual(
    history.map((row) => [row.active, row.event, row.scope_version.revision]),
    [
      [true, "activate", 0],
      [false, "deactivate", 1],
      [false, "resume", 2],
    ],
  );
  // Exercise an allowed operation without retaining artificial data.
  const rollback = new Error("operational write after resume");
  await assert.rejects(
    as(db, "admin", async (tx) => {
      const inserted = await tx.unsafe(manual);
      assert.equal(inserted.count, 1);
      throw rollback;
    }),
    (error) => error === rollback,
  );
  assert.deepEqual(await snapshot(db), reconciled);
  console.log(
    "ok 7 - deactivation held, exact reconciliation, operational resume with external and payment holds",
  );
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await isolated();
  await isolated(async (db, readLog) => {
    await fixture(db);
    const installer = await db.reserve();
    try {
      await installer.unsafe(read("docs/proposals/c1/containment.sql")).simple();
    } finally {
      installer.release();
    }
    await checkTransitions(db, { as, snapshot, reconcileFixture, readLog });
  });
}
