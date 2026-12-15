// node tests/sql/c1-job.mjs. Run standalone, never against a configured database.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import * as harness from "./c1.mjs";
import { job, main, operationsMonth, previous, readSource } from "./c1-job-bridge.mjs";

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
  // Have the real checkout trigger seed pending tasks even on machines
  // that run this scenario after December 2026.
  await db`update payout_reservations set checkin_date=current_date + 5, checkout_date=current_date + 8
    where id in (fixture_id('local-12-2'),fixture_id('local-12-4')) and checkout_date <= current_date`;
  await db`update payout_reservations set checkin_date='2026-12-20', checkout_date='2026-12-23'
    where id in (fixture_id('local-12-2'),fixture_id('local-12-4')) and checkout_date <> '2026-12-23'`;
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
      from generate_series(1,19) n cross join (values (12,date '2026-12-20'),(1,date '2027-01-20'),(2,date '2027-02-20')) m(period,d)
      order by checkin_date,id`;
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
async function settledMonth(db, ref, stays) {
  const baseline = ref === main;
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
    ref,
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
  const { pgErrors, result, committed } = await run();
  assert.deepEqual(pgErrors, ["23514"]);
  assert.equal(result.status, "degraded");
  assert.equal(result.properties, 18);
  assert.equal(result.updated, committed.length);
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

// A technically valid HTTP response with inconsistent pagination must not lead to
// reconciliation. A financial 404 is not evidence that a reservation disappeared.
async function uncertainInputs(db, run, stays, original, ids) {
  const [target] = await db`select fixture_id('other-core2') as property,
    fixture_id('core-12-2') as central,fixture_id('local-12-2') as id`;
  const read = async () =>
    (
      await db`select to_jsonb(r) as row,
    (select jsonb_agg(to_jsonb(t) order by id) from op_tasks t where t.payout_reservation_id=r.id) as tasks,
    (select jsonb_agg(to_jsonb(a) order by id) from payout_reservation_adjustments a where a.reservation_id=r.id) as changes
    from payout_reservations r where r.id=${target.id}`
    )[0];
  const before = await read();
  assert.equal(before.changes.length, 1);
  assert.equal(before.tasks.length, 1);
  const invalid = await run({ badCount: target.property });
  assert.equal(invalid.result.status, "degraded");
  assert.deepEqual(invalid.result.failedProjects, ["TEST-2"]);
  assert.deepEqual(invalid.result.skippedProjects.sort(), pilot);
  assert.equal(invalid.result.projectResults.find((p) => p.code === "TEST-2").outcome, "failed");
  assert.equal(invalid.result.readFailures, 1);
  assert.equal(invalid.result.properties, 18);
  assert.equal(invalid.result.removed, 0);
  assert.deepEqual(await read(), before);
  assert.deepEqual(await audit(db), original);
  assert.deepEqual(await persisted(db, stays), ids);
  const cancelled = await run({ cancel: target.central });
  assert.deepEqual(cancelled.result.reviewProjects, ["TEST-2"]);
  assert.equal(cancelled.result.pendingReview, 1);
  assert.equal(cancelled.result.removed, 0);
  assert.deepEqual(await read(), before);
  assert.deepEqual(await audit(db), original);
  assert.deepEqual(await persisted(db, stays), ids);
  const missing = await run({ missingReceivable: target.central });
  const { result } = missing;
  assert.equal(result.status, "review");
  assert.equal(result.pendingReview, 1);
  assert.deepEqual(result.reviewProjects, ["TEST-2"]);
  assert.deepEqual(result.skippedProjects.sort(), pilot);
  assert.equal(result.properties, 18);
  assert.equal(result.reviewUpdates, 1);
  assert.equal(result.projectResults.find((p) => p.code === "TEST-2").outcome, "review");
  assert.equal(result.updated + result.reviewUpdates, missing.committed.length);
  assert.equal(result.failed + result.removed + result.imported, 0);
  const after = await read();
  assert.ok(after.row.missing_amounts.includes("inconsistent"));
  assert.deepEqual(after.tasks, before.tasks);
  assert.deepEqual(after.changes, before.changes);
  assert.deepEqual(
    {
      ...after.row,
      missing_amounts: before.row.missing_amounts,
      updated_at: before.row.updated_at,
    },
    before.row,
  );
  assert.deepEqual(await audit(db), original);
  assert.deepEqual(await persisted(db, stays), ids);
  const next = await run();
  assertRound(next, true);
  assert.deepEqual((await read()).row.missing_amounts, before.row.missing_amounts);
  console.log(
    "ok - inconsistent page, financial 404 and normal retry preserve IDs, dependencies and amounts",
  );
}

// A move into the next competence must preserve the local reservation and
// the pending task in both directions, including the month scanned first.
async function move(db, run, stays, original, ids) {
  const lookup = async () =>
    (
      await db`select r.id,r.central_reservation_id as central,t.id as task,
       to_char(t.due_date,'YYYY-MM-DD') as due
    from payout_reservations r join op_tasks t on t.payout_reservation_id=r.id
    where r.id=fixture_id('local-12-4')`
    )[0];
  const before = await lookup();
  const source = stays.find((row) => row.id === before.central);
  for (const month of ["2027-01", "2026-12"]) {
    source.checkin_date = month + "-20";
    source.checkout_date = month + "-23";
    const moved = await run();
    assertRound(moved, true);
    assert.equal(moved.result.imported, 0);
    assert.equal(moved.result.updated, moved.committed.length);
    assert.equal(moved.committed.filter((id) => id === before.id).length, 1);
    assert.deepEqual(await lookup(), { ...before, due: source.checkout_date });
    assert.deepEqual(await audit(db), original);
    assert.deepEqual(await persisted(db, stays), ids);
  }
  console.log("ok - change of competence in both directions preserves reservation and task IDs");
}

async function recovery(db, run, stays, original, ids) {
  // Reconcile only the synthetic fixture, while held. No outside consumer can
  // observe a partially reconciled state in the isolated transaction.
  await harness.reconcileFixture(db);
  const before = await audit(db);
  for (const key of ["expenses", "adjustments", "history", "excluded"])
    assert.deepEqual(before[key], original[key]);
  for (const key of ["reservations", "tasks"]) {
    const stable = (rows) => rows.map((r) => ({ ...r, implementation_id: null, updated_at: null }));
    assert.deepEqual(stable(before[key]), stable(original[key]));
  }
  const approved = async () => (await db`select c1.scope_version() as version`)[0].version;
  await db`select c1.set_active(false,'desativação sintética',${db.json(await approved())})`;
  const held = await run();
  assertRound(held, true);
  assert.deepEqual(await audit(db), before);
  assert.deepEqual(await persisted(db, stays), ids);
  await db`select c1.resume('revisão sintética concluída',${db.json(await approved())})`;
  const [state] = await db`select (not active and not resume_pending and external_hold) as safe,
    (select count(*) from payout_reservations r join implementation_projects p on p.id=r.implementation_id
     where p.code in ('IMP-00015','IMP-00023') and p.core_property_id = case
         when p.code='IMP-00023' then fixture_id('core-a') else fixture_id('core-d') end)::int as reconciled
     from c1.control`;
  assert.deepEqual(state, { safe: true, reconciled: 7 });

  // The first two December writes in IMP-00023 are separate transactions.
  // Force PostgreSQL to reject the second one after the first committed.
  const pair = await db`select r.id,r.central_reservation_id as central from payout_reservations r
    where implementation_id=fixture_id('a') and checkin_date between '2026-12-01' and '2026-12-31' order by checkin_date`;
  assert.equal(pair.length, 2);
  const refused = stays.find((r) => r.id === pair[1].central);
  refused.amount += 900;
  await db`alter table payout_reservations add constraint test_resumed_write
    check (central_reservation_id<>fixture_id('central6') or gross_cents=50000) not valid`;
  const first = await run();
  assert.deepEqual(first.pgErrors, ["23514"]);
  assert.deepEqual(
    first.attempts.filter((id) => pair.some((p) => id === p.id)),
    pair.map((p) => p.id),
  );
  assert.ok(first.committed.includes(pair[0].id));
  assert.ok(!first.committed.includes(pair[1].id));
  assert.equal(first.result.status, "degraded");
  assert.deepEqual(first.result.partialProjects, ["IMP-00023"]);
  assert.deepEqual(first.result.completedProjects.sort(), [...free, "IMP-00015"].sort());
  assert.deepEqual(
    first.result.projectResults.find((p) => p.code === "IMP-00023"),
    {
      code: "IMP-00023",
      outcome: "partial",
      updated: 1,
      imported: 0,
      removed: 0,
      identityUpdates: 0,
      reviewUpdates: 0,
    },
  );
  assert.equal(first.result.writeFailures, 1);
  assert.equal(first.result.failed, 1);
  assert.equal(first.result.updated, first.committed.length);
  assert.equal(first.result.imported + first.result.removed, 0);
  assert.equal(new Set(first.committed).size, first.committed.length);
  assert.deepEqual(await audit(db), before);
  assert.deepEqual(await persisted(db, stays), ids);
  await db`select c1.resuspend('falha sintética no primeiro ciclo',${db.json(await approved())})`;
  const [after] = await db`select active,external_hold,resume_pending,
    (select array_agg(event order by id) from c1.changes) as events,
    (select count(*)::int from implementation_projects p join c1.targets() t on p.id=t.id
      where p.core_property_id=t.official and p.code=t.code) as correct
    from c1.control`;
  assert.deepEqual(after, {
    active: true,
    external_hold: true,
    resume_pending: false,
    events: ["activate", "deactivate", "resume", "resuspend"],
    correct: 2,
  });
  await db`alter table payout_reservations drop constraint test_resumed_write`;
  const safe = await run();
  assertRound(safe, true);
  assert.deepEqual(
    safe.result.projectResults
      .filter((p) => p.outcome === "protected")
      .map((p) => p.code)
      .sort(),
    pilot,
  );
  assert.deepEqual(await persisted(db, stays), ids);
  assert.deepEqual(await audit(db), before);
  console.log(
    JSON.stringify({
      firstAfterResume: first.result.properties,
      updated: first.result.updated,
      partial: first.result.partialProjects.length,
      resuspended: safe.result.skippedProjects.length,
      continued: safe.result.properties,
    }),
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

async function money(db) {
  const [totals] = await db`select
    sum(r.gross_cents) filter(where p.code like 'TEST-%' and r.checkin_date>='2026-12-01')::int as gross,
    sum(r.gross_cents) filter(where p.code in ('IMP-00015','IMP-00023'))::int as pilot,
    (select sum(amount_cents)::int from property_expenses) as expenses
    from payout_reservations r join implementation_projects p on p.id=r.implementation_id`;
  assert.deepEqual(totals, { gross: 1247073, pilot: 370000, expenses: 200 });
  return totals;
}

// Compare the server summary with the rows returned after COMMIT, grouped from
// the database itself. Every scenario here requires zero removes and no retries
// that count the same local reservation twice in one POST.
async function verifyResults(db, { result, committed }) {
  const actual = await db`select p.code,count(r.id)::int as writes
    from implementation_projects p left join payout_reservations r on r.implementation_id=p.id
      and r.id=any(${db.array(committed)}::uuid[])
    where p.operational_status='operacao' and p.core_property_id is not null group by p.code`;
  assert.equal(new Set(committed).size, committed.length);
  const results = result.projectResults;
  assert.equal(results.length, 21);
  assert.equal(actual.length, results.length);
  for (const project of actual) {
    const item = results.find((r) => r.code === project.code);
    assert.equal(item.removed, 0);
    assert.equal(
      item.imported + item.updated + item.identityUpdates + item.reviewUpdates,
      project.writes,
    );
  }
  for (const key of ["imported", "updated", "removed", "reviewUpdates", "identityUpdates"])
    assert.equal(
      results.reduce((total, r) => total + r[key], 0),
      result[key],
    );
}

async function scenario(db, mode, ref, held) {
  const baseline = ref === main;
  const stays = await seed(db);
  const original = await audit(db);
  if (!baseline) {
    const installer = await db.reserve();
    try {
      await installer.unsafe(readSource(ref, "docs/proposals/c1/containment.sql")).simple();
    } finally {
      installer.release();
    }
  }
  if (held) {
    const [review] = await db`select c1.scope_version() as version`;
    await db`select c1.set_active(true,'Teste do job',${db.json(review.version)})`;
  }
  const handler = job(db, ref, stays);
  const run = async (options) => {
    const response = await handler(options);
    if (!ref) await verifyResults(db, response);
    return response;
  };
  const selected =
    await db`select core_property_id from implementation_projects where code like 'TEST-%'
    or (not ${held} and code in ('IMP-00015','IMP-00023'))`;
  let ids;
  // First cycle inserts new data. Three steady cycles per latency follow.
  for (const [index, latency] of [0, 0, 0, 0, 2, 2, 2].entries()) {
    const round = await run({ latency });
    assertRound(round, held, baseline);
    assert.deepEqual(round.projects.sort(), selected.map((p) => p.core_property_id).sort());
    const current = await persisted(db, stays);
    if (held) assert.deepEqual(await audit(db), original);
    if (index === 0) {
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
    assert.equal(writes, held ? 57 : 62);
    assert.equal(imported + updated, writes);
    assert.equal(round.committed.length, writes);
    assert.equal(scopes, baseline ? 0 : 1 + writes);
    console.log(
      JSON.stringify({
        mode,
        iteration: index + 1,
        latency,
        ms,
        calls,
        scopes,
        writes,
        core,
        properties,
        imported,
        updated,
        ...(await money(db)),
      }),
    );
  }
  console.log(JSON.stringify({ mode, ...(await locks(db, baseline)) }));
  await settledMonth(db, ref, stays);
  if (held && !ref) {
    await uncertainInputs(db, run, stays, original, ids);
    await move(db, run, stays, original, ids);
    await failOne(db, run, stays);
    await recovery(db, run, stays, original, ids);
  }
}
// Reuse the same real handler, fixture and persisted assertions in a single-cycle
// installation test, without running the historical benchmark on import.
export { seed, audit, persisted, verifyResults, assertRound };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const variants = [
    ["main", main, false],
    ["C1.1-off", previous, false],
    ["C1.1-on", previous, true],
    ["C1.2-off", null, false],
    ["C1.2-on", null, true],
  ];
  console.log("Benchmark references", main, previous);
  const selected = variants.filter(([mode]) => !process.argv[2] || process.argv[2] === mode);
  assert.ok(selected.length, "Unknown variant");
  for (const args of selected) await harness.isolated((db) => scenario(db, ...args));
}
