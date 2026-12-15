// node tests/sql/c1-job.mjs. Run standalone, never against a configured database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import * as harness from "./c1.mjs";
import { job, main, operationsMonth } from "./c1-job-bridge.mjs";

const sql = readFileSync(
  new URL("../../docs/proposals/c1/containment.sql", import.meta.url),
  "utf8",
);
const pilot = ["IMP-00015", "IMP-00023"];
const free = Array.from({ length: 19 }, (_, i) => "TEST-" + (i + 1)).sort();

async function seed(db) {
  await harness.fixture(db, { job: true });
  // Pin the reporting dates of the seven fixture rows. Existing tasks keep their IDs.
  await db`update payout_reservations r set checkin_date=departure-1,checkout_date=departure,
    guest_name='Sintético', guest_document='SYNTHETIC',notes='[finance-contract:finance-v1.2.0-2026-12-08]'
    from (select fixture_id('res'||n) as id,
      case when n<=2 then date '2026-11-16'+n
           when n<=4 then date '2026-12-18'+n
           when n=6 then date '2027-01-01'
           else date '2027-01-12'+n end as departure
      from generate_series(1,7) n) s where s.id=r.id`;
  await db`update property_expenses set occurred_on='2026-11-14'`;
  // Each free project has an untouched November row and a December row requiring an update.
  await db`insert into payout_reservations
    (id,implementation_id,central_reservation_id,channel,guest_name,checkin_date,checkout_date,gross_cents)
    select fixture_id('local-'||period||'-'||n),fixture_id('ok'||n),
      fixture_id('core-'||period||'-'||n),'direta','Sintético',make_date(2026,period,20),make_date(2026,period,23),11000+n
    from generate_series(1,19) n cross join generate_series(11,12) period`;
  await db.begin(async (tx) => {
    await tx`select set_config('request.jwt.claim.sub',fixture_id('finance')::text,true)`;
    await tx`select admin_adjust_payout_amounts(id,'{"gross":70000}','{"gross":70000}','Ajuste sintético')
      from payout_reservations where id in (fixture_id('res3'),fixture_id('local-12-2'))`;
  });
  const [selection] = await db`select count(core_property_id)::int as linked,
    count(*) filter(where operational_status='operacao' and core_property_id is not null)::int as eligible,
    count(*) filter(where code='IMP-00007' and status='prospect' and operational_status='nao_classificado' and core_property_id is not null)::int as prospect,
    count(*) filter(where code='IMP-00024' and core_property_id is null)::int as a106
    from implementation_projects`;
  assert.deepEqual(selection, { linked: 22, eligible: 21, prospect: 1, a106: 1 });
  const periods = await db`select p.code,
     array(select to_char(r.checkin_date,'YYYY-MM') from payout_reservations r where r.implementation_id=p.id order by 1) as stays,
     array(select to_char(t.due_date,'YYYY-MM') from op_tasks t where t.implementation_id=p.id order by 1) as cleanings,
     array(select to_char(e.occurred_on,'YYYY-MM') from property_expenses e where e.implementation_id=p.id and e.charged_to_owner) as expenses
    from implementation_projects p where code in ('IMP-00015','IMP-00023') order by code`;
  assert.deepEqual(
    [...periods],
    [
      {
        code: "IMP-00015",
        stays: ["2026-11", "2026-12", "2026-12"],
        cleanings: ["2026-12", "2027-01"],
        expenses: ["2026-11"],
      },
      {
        code: "IMP-00023",
        stays: ["2026-11", "2026-12", "2027-01", "2027-01"],
        cleanings: ["2026-12", "2027-01", "2027-01"],
        expenses: ["2026-11"],
      },
    ],
  );
  // Core's synthetic identity is fixed independently of implementation_projects.
  const stays = await db`
    select fixture_id('central'||n) as id,fixture_id(case when n in (1,3,5,7) then 'core-d' else 'core-a' end) as property_id,
      to_char(checkin_date,'YYYY-MM-DD') as checkin_date,to_char(checkout_date,'YYYY-MM-DD') as checkout_date,
      'direta' as channel,50000 as amount
      from generate_series(1,7) n join payout_reservations r on r.id=fixture_id('res'||n)
    union all
    select fixture_id('core-'||period||'-'||n),fixture_id('other-core'||n),
      to_char(d,'YYYY-MM-DD'),to_char(d+3,'YYYY-MM-DD'),'direta',20000+n*100+period
      from generate_series(1,19) n cross join (values (12,date '2026-12-20'),(1,date '2027-01-20'),(2,date '2027-02-20')) m(period,d)`;
  assert.equal(stays.length, 64);
  return stays;
}

async function audit(db) {
  const [rows] = await db`select
    (select jsonb_agg(to_jsonb(r) order by r.id) from payout_reservations r
     where r.implementation_id in (fixture_id('a'),fixture_id('d'))) as reservations,
    (select jsonb_agg(to_jsonb(t) order by t.id) from op_tasks t
     where t.implementation_id in (fixture_id('a'),fixture_id('d'))) as tasks,
    (select jsonb_agg(to_jsonb(e) order by e.id) from property_expenses e) as expenses,
    (select jsonb_agg(to_jsonb(a) order by a.id) from payout_reservation_adjustments a) as adjustments,
    (select jsonb_agg(to_jsonb(r) order by r.id) from payout_reservations r
     where checkin_date < '2026-12-01' and implementation_id not in(fixture_id('a'),fixture_id('d'))) as history,
    (select jsonb_agg(to_jsonb(p) order by p.id) from implementation_projects p
     where p.code in ('IMP-00007','IMP-00024')) as excluded,
    (select count(*) from payout_transfers where implementation_id in (fixture_id('a'),fixture_id('d')))
      +(select count(*) from payout_payment_requests) as payouts,
    (select count(*) from owner_portal_accounts)+(select count(*) from owner_workspace_links)
      +(select count(*) from owner_portal_invitations) as access`;
  assert.equal(rows.reservations.length, 7);
  assert.equal(rows.tasks.filter((t) => t.status === "pendente" && t.kind === "limpeza").length, 5);
  assert.equal(rows.tasks.filter((t) => t.due_date.startsWith("2026-12")).length, 2);
  assert.equal(rows.tasks.filter((t) => t.due_date.startsWith("2027-01")).length, 3);
  assert.equal(rows.expenses.filter((e) => e.charged_to_owner).length, 2);
  assert.equal(rows.adjustments.length, 2);
  assert.equal(rows.history.length, 19);
  assert.equal(Number(rows.payouts) + Number(rows.access), 0);
  return rows;
}

async function persisted(db, stays) {
  const { length } = stays;
  const rows =
    await db`select r.id,r.central_reservation_id as central,p.core_property_id as property,r.gross_cents::int as gross,
    r.manual_amounts as manual,to_char(r.checkin_date,'YYYY-MM-DD') as date
    from payout_reservations r join implementation_projects p on p.id=r.implementation_id
    where p.code like 'TEST-%' and r.checkin_date>='2026-12-01' order by r.id`;
  assert.equal(rows.length, length - 7);
  const byID = new Map(stays.map((r) => [r.id, r]));
  for (const row of rows) {
    const expected = byID.get(row.central);
    assert.equal(row.property, expected.property_id);
    assert.equal(row.date, expected.checkin_date);
    assert.equal(row.gross, row.manual.includes("gross") ? 70000 : expected.amount);
  }
  const [totals] =
    await db`select count(*)::int as n, count(distinct central_reservation_id)::int as unique_ids,
     (select count(*)=count(distinct payout_reservation_id) from op_tasks) as unique_tasks,
     (select count(*) from op_tasks t join payout_reservations r on r.id=t.payout_reservation_id
        where r.implementation_id<>t.implementation_id or r.checkout_date<>t.due_date)::int as misplaced,
     count(*) filter(where implementation_id in (fixture_id('prospect'),fixture_id('a106')))::int as excluded
     from payout_reservations`;
  assert.deepEqual(totals, {
    n: 83,
    unique_ids: 83,
    unique_tasks: true,
    misplaced: 0,
    excluded: 0,
  });
  return rows.map((r) => r.id);
}

function assertRound(round, held, baseline = false) {
  assert.equal(round.status, 200);
  assert.deepEqual(round.pgErrors, []);
  const result = round.result;
  assert.equal(result.failed, 0);
  assert.equal(result.removed, 0);
  assert.equal(result.properties, held ? 19 : 21);
  assert.equal(new Set(round.projects).size, result.properties);
  assert.equal(round.projects.length, result.properties);
  if (baseline) return;
  assert.equal(result.eligibleProjects, 21);
  assert.deepEqual(result.completedProjects.sort(), held ? free : [...free, ...pilot].sort());
  assert.deepEqual(result.partialProjects, []);
  assert.deepEqual(result.skippedProjects.sort(), held ? pilot : []);
  assert.equal(result.status, held ? "contained" : "completed");
}

// A single synthetic settlement on a non-pilot property. Only the controls
// differ between the main and the two C1 runs. No permission is widened.
async function settledMonth(db, baseline, stays) {
  const [project] =
    await db`select id,code,core_property_id from implementation_projects where id=fixture_id('ok6')`;
  const [payment] =
    await db`insert into payout_transfers(implementation_id,competence,paid_on,amount_cents)
    values(${project.id},'2027-01',current_date,7000) returning id`;
  assert.ok(payment.id);
  const read = async () =>
    (
      await db`select gross_cents::int as gross from payout_reservations
    where central_reservation_id=fixture_id('core-1-6')`
    )[0].gross;
  assert.equal(await read(), 20601);
  await operationsMonth(
    db,
    baseline,
    stays.map((row) => ({ ...row, amount: row.amount + 1000 })),
    project,
  );
  const gross = await read();
  assert.equal(gross, baseline ? 21601 : 20601);
  console.log(
    "Settled competence, operations sees no transfer, amount preserved:",
    gross === 20601,
  );
}

async function failOne(db, run, stays) {
  // PostgreSQL itself rejects one real UPDATE. NOT VALID preserves all pre-existing rows.
  await db`alter table payout_reservations add constraint test_fail_one
    check (central_reservation_id<>fixture_id('core-2-8')) not valid`;
  const feb = stays.filter((r) => r.checkin_date.startsWith("2027-02"));
  for (const r of feb) r.amount += 1000;
  const { pgErrors, result } = await run();
  assert.deepEqual(pgErrors, ["23514"]);
  assert.equal(result.status, "degraded");
  assert.equal(result.properties, 18);
  assert.equal(result.completedProjects.length, 18);
  assert.deepEqual(result.partialProjects, ["TEST-8"]);
  assert.deepEqual(result.skippedProjects.sort(), pilot);
  assert.equal(result.writeFailures, 1);
  assert.equal(result.readFailures + result.authorizationFailures, 0);
  const [proof] = await db`select count(*) filter(where gross_cents>=21000)::int as changed,
    bool_and(gross_cents=20802) filter(where central_reservation_id=fixture_id('core-2-8')) as preserved
    from payout_reservations where checkin_date>='2027-02-01'`;
  assert.deepEqual(proof, { changed: 18, preserved: true });
  await db`alter table payout_reservations drop constraint test_fail_one`;
}

async function recovery(db, run, stays, original, ids) {
  await db`select c1.set_active(false,'desativação sintética',c1.scope_version())`;
  await assert.rejects(db`select c1.resume('sem correção',c1.scope_version())`, { code: "55000" });
  const held = await run();
  assertRound(held, true);
  assert.deepEqual(await audit(db), original);
  assert.deepEqual(await persisted(db, stays), ids);
  await harness.reconcileFixture(db);
  const before = await audit(db);
  await db`select c1.resume('revisão sintética concluída',c1.scope_version())`;
  const resumed = await run();
  assertRound(resumed, false);
  assert.equal(resumed.result.imported, 0);
  assert.deepEqual(await persisted(db, stays), ids);
  const after = await audit(db);
  assert.deepEqual(after, before);
  for (const key of ["expenses", "adjustments", "history", "excluded"])
    assert.deepEqual(after[key], original[key]);
  for (const key of ["reservations", "tasks"]) {
    const stable = (rows) => rows.map((r) => ({ ...r, implementation_id: null, updated_at: null }));
    assert.deepEqual(stable(after[key]), stable(original[key]));
  }
  const [state] = await db`select (not active and not resume_pending and external_hold) as safe,
    (select count(*) from payout_reservations r join implementation_projects p on p.id=r.implementation_id
     where p.code in ('IMP-00015','IMP-00023') and p.core_property_id = case
         when p.code='IMP-00023' then fixture_id('core-a') else fixture_id('core-d') end)::int as reconciled
     from c1.control`;
  assert.deepEqual(state, { safe: true, reconciled: 7 });
  console.log(
    "Recovery passed: inverted hold, 7 reservation IDs, 5 task IDs, 2 expenses, access held",
  );
}

// Contention probe on a free project. Not part of the timings of the cron handler.
async function locks(db, baseline) {
  const holder = await db.reserve(),
    writer = await db.reserve();
  try {
    await holder`begin`;
    await writer`begin`;
    const [who] = await writer`select pg_backend_pid() as pid`;
    if (!baseline) await holder`select 1 from c1.control for update`;
    await writer`set local role service_role`;
    const start = performance.now();
    const write =
      writer`update payout_reservations set notes=notes where id=fixture_id('local-12-19') returning id`.then(
        (rows) => ({ count: rows.length, ms: Math.round((performance.now() - start) * 10) / 10 }),
      );
    await sleep(50);
    const [wait] = await db`select cardinality(pg_blocking_pids(${who.pid}))::int as blockers`;
    await holder`rollback`;
    const result = await write;
    assert.equal(wait.blockers, baseline ? 0 : 1);
    assert.equal(result.count, 1);
    return { blockers: wait.blockers, writerMs: result.ms };
  } finally {
    await holder`rollback`;
    await writer`rollback`;
    holder.release();
    writer.release();
  }
}

async function scenario(db, mode) {
  const baseline = mode === "main",
    held = mode === "on";
  const stays = await seed(db);
  const original = await audit(db);
  if (!baseline) {
    const installer = await db.reserve();
    try {
      await installer.unsafe(sql).simple();
    } finally {
      installer.release();
    }
  }
  if (held) await db`select c1.set_active(true,'Teste do job',c1.scope_version())`;
  const run = job(db, baseline, stays);
  const selected =
    await db`select core_property_id from implementation_projects where code like 'TEST-%'
    or (not ${held} and code in ('IMP-00015','IMP-00023'))`;
  let ids;
  for (let iteration = 1; iteration <= 2; iteration++) {
    const round = await run();
    assertRound(round, held, baseline);
    assert.deepEqual(round.projects.sort(), selected.map((p) => p.core_property_id).sort());
    const current = await persisted(db, stays);
    if (held) assert.deepEqual(await audit(db), original);
    if (iteration === 1) {
      ids = current;
      assert.equal(round.result.imported, 38);
    } else {
      assert.deepEqual(current, ids);
      assert.equal(round.result.imported, 0);
    }
    const {
      ms,
      calls,
      writes,
      core,
      scopes,
      result: { properties, imported, updated },
    } = round;
    console.log(
      JSON.stringify({
        mode,
        iteration,
        ms,
        calls,
        scopes,
        writes,
        core,
        properties,
        imported,
        updated,
      }),
    );
  }
  console.log(JSON.stringify({ mode, ...(await locks(db, baseline)) }));
  await settledMonth(db, baseline, stays);
  if (held) {
    await failOne(db, run, stays);
    await recovery(db, run, stays, original, ids);
  }
}
console.log("Main benchmark at", main);
for (const mode of ["main", "off", "on"]) await harness.isolated((db) => scenario(db, mode));
