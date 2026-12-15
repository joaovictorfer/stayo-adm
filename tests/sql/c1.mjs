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

async function fixture(db) {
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
  await run(rows);
}

async function runSuite(db) {
  await fixture(db);
  const [identity] = await db.unsafe(read("docs/proposals/c1/preflight-admin.sql")).simple();
  assert.equal(identity.filter((r) => r.blocked && r.matches_report).length, 2);
  assert.equal(Number(identity[0].eligible), 21);
  assert.equal(Number(identity[0].remaining), 19);
  assert.equal((await db`select count(*)::int as n from op_tasks`)[0].n, 5);
  await access(db, false);
  const original = await snapshot(db);
  const installer = await db.reserve();
  try {
    await installer.unsafe(read("docs/proposals/c1/containment.sql")).simple();
  } finally {
    installer.release();
  }
  assert.deepEqual(await snapshot(db), original);
  await checks(db);
  const afterInstall = read("docs/proposals/c1/monitor-admin.sql").split("-- Exclusivamente")[1];
  const [[state]] = await db.unsafe("-- Exclusivamente" + afterInstall).simple();
  assert.equal(state.active, false);
  assert.equal(Number(state.pending_operations), 0);
  assert.equal(Number(state.enabled_guards), 96);
  assert.equal(Number(state.restrictive_policies), 8);
}

async function isolated() {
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
    await runSuite(db);
  } finally {
    try {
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
const flip = (tx, active) =>
  tx`select c1.set_active(${active}, 'Validação C1 em banco sintético isolado')`;
const manual = `insert into payout_reservations(implementation_id,channel,guest_name,checkin_date,checkout_date)
 values(fixture_id('a'),'direta','Teste',current_date,current_date+1)`;
const upload = `select public.c1_begin_upload('receipt',id) as lease from payout_payment_requests`;
const finalize = `select admin_finalize_payout(id,100,current_date,implementation_id::text||'/'||id::text||'/receipt',
 'synthetic.pdf','application/pdf',100) from payout_payment_requests`;
const publish = `select admin_publish_owner_workspace(fixture_id('a'),repeat('f',64),
  jsonb_build_object('implementationId',fixture_id('a'),'months','[]'::jsonb,'history','[]'::jsonb))`;
const importOwner = `select c1_import_owner(fixture_id('a'),fixture_id('core-d'),
  fixture_id('imported'),'Teste',null,null)`;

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
async function activateWithWriter(db) {
  const writer = await db.reserve();
  const control = await db.reserve();
  let activation;
  try {
    await writer`begin`;
    await writer`set local role service_role`;
    await writer`update payout_reservations set gross_cents=1 where id=fixture_id('res1')`;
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
    await writer`rollback`;
    assert.equal(await activation, null);
  } finally {
    await writer`rollback`;
    await activation;
    writer.release();
    control.release();
  }
}

async function access(db, active, ordinary = "b") {
  const [links] = await as(
    db,
    "anon",
    (tx) => tx`select
    owner_workspace_resolve(repeat('a',64)) is not null as restricted,
    owner_workspace_resolve(repeat(${ordinary},64)) is not null as ordinary,
    public_stayo_charge(repeat('c',64)) is not null as charge`,
    "read only",
  );
  assert.deepEqual(links, { restricted: !active, ordinary: true, charge: !active });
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
    ordinary: true,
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
    if (["super_admin", "admin"].includes(profile)) {
      await blocked(db, profile, importOwner);
    } else {
      await assert.rejects(
        as(db, profile, (tx) => tx.unsafe(importOwner)),
        { code: "42501" },
      );
    }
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
    `select admin_publish_owner_workspace(fixture_id('ok1'),repeat('f',64),jsonb_build_object(
      'implementationId',fixture_id('ok1'),'months','[]'::jsonb,
      'history',jsonb_build_array(jsonb_build_object('id',fixture_id('history-a')))))`,
    `select admin_publish_owner_workspace(fixture_id('ok1'),repeat('f',64),jsonb_build_object(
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

// Exercise both independent identifier sets in a rollback-only fixture variant:
// local-only A/D, two unrelated local projects carrying Core-only A/D.
async function independentKeys(db) {
  const rollback = new Error("fixture only");
  await assert.rejects(
    db.begin(async (tx) => {
      await tx`update implementation_projects set core_property_id=null where id in (fixture_id('a'),fixture_id('d'))`;
      await tx`update implementation_projects set core_property_id=case when id=fixture_id('ok2') then fixture_id('core-a') else fixture_id('core-d') end
      where id in (fixture_id('ok2'),fixture_id('ok3'))`;
      await flip(tx, true);
      await tx`set local role service_role`;
      assert.equal((await scope(tx)).implementation_ids.length, 4);
      for (const label of ["a", "d", "ok2", "ok3"]) {
        await assert.rejects(
          tx.savepoint(
            (q) => q`insert into op_tasks(title,due_date,implementation_id)
        values ('Teste',current_date,fixture_id(${label}))`,
          ),
          { code: "42501", message: /Vínculo em revisão/i },
        );
      }
      throw rollback;
    }),
    (e) => e === rollback,
  );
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

  await independentKeys(db);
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
  console.log("ok 4 - six active profiles, inactive, no profile, account, anon and BYPASSRLS");
  await writes(db);
  await access(db, true);
  assert.deepEqual(await snapshot(db), initial);
  console.log(
    "ok 5 - direct, global, derived, payment, upload and publishing paths, unchanged row digests",
  );

  // Commit a synthetic batch on the 19 allowed properties, including IMP-00007.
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
    exists(select from payout_reservations where implementation_id=fixture_id('ok7')) as extra,
    (select count(*)::int from op_tasks) as tasks`;
  assert.deepEqual(kept, { intact: true, extra: true, tasks: 24 });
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
    (tx) => tx`select admin_publish_owner_workspace(
      fixture_id('ok1'),repeat('d',64),jsonb_build_object(
      'implementationId',fixture_id('ok1'),'months',jsonb_build_array(
         jsonb_build_object('reservations',jsonb_build_array(jsonb_build_object('id',id)))),
       'history','[]'::jsonb)) as id from payout_reservations where implementation_id=fixture_id('ok1')`,
  );
  assert.ok(published.id);
  const ordinary = (tx) => tx`select c1_import_owner(fixture_id('ok7'),fixture_id('other-core7'),
    fixture_id('test-person'),'Teste',null,null) as result`;
  for (const [actor, created] of [
    ["admin", true],
    ["super_admin", false],
  ]) {
    const [row] = await as(db, actor, ordinary);
    assert.deepEqual(row.result, { created, linked: created });
  }
  console.log(
    "ok 6 - 19/21 eligible projects processed, 19 routine creations, IMP-00007 allowed and IMP-00024 intact",
  );

  await access(db, true, "d");
  await flip(db, false);
  assert.equal((await as(db, "admin", scope)).active, false);
  await access(db, false, "d");
  const history = await db`select active,reason,changed_by from c1.changes order by id`;
  assert.ok(
    history.every((event) => event.changed_by === "postgres" && event.reason.includes("C1")),
  );
  assert.deepEqual(
    history.map((row) => row.active),
    [true, false],
  );
  await as(db, "admin", (tx) => tx.unsafe(manual));
  await as(db, "finance", (tx) => tx.unsafe(finalize));
  await as(db, "finance", (tx) => tx.unsafe(publish));
  assert.equal((await db`select count(*)::int as n from payout_transfers`)[0].n, 1);
  console.log("ok 7 - reversal audited and existing payment request usable again");
}
await isolated();
