import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

const version = async (db) => (await db`select c1.scope_version() as v`)[0].v;
const activate = (db, approval) =>
  db`select c1.set_active(true,'Corte sintético',${db.json(approval)})`;
const suspend = (db, approval) =>
  db`select c1.resuspend('Incidente de teste',${db.json(approval)})`;
const deactivate = (db, approval) =>
  db`select c1.set_active(false,'Desativação sintética',${db.json(approval)})`;
const resume = (db, approval) => db`select c1.resume('Retomada sintética',${db.json(approval)})`;

// Each transaction writes only one kind of derived row. A separate session
// attempts the transition with the independently captured approval and waits
// for that specific writer's commit. No project row is touched.
async function staleAfterCommit(db, transition, kind, statement, readLog) {
  const before = await version(db);
  const writer = await db.reserve();
  const cut = await db.reserve();
  let outcome;
  try {
    await writer`begin`;
    await writer`set local role service_role`;
    assert.equal((await writer.unsafe(statement)).count, 1);
    const [{ pid }] = await cut`select pg_backend_pid() as pid`;
    outcome = transition(cut, before).then(
      () => null,
      (e) => e,
    );
    let blocked = false;
    for (let i = 0; i < 120 && !blocked; i++) {
      [{ blocked }] =
        await writer`select pg_backend_pid()=any(pg_blocking_pids(${pid}::int)) as blocked`;
      if (!blocked) await wait(10);
    }
    assert.ok(blocked, kind + " writer must hold up the transition");
    await writer`commit`;
    const error = await outcome;
    assert.equal(error?.code, "40001", kind);
    const after = await version(db);
    assert.deepEqual(after.projects, before.projects);
    assert.deepEqual(after.state, before.state);
    assert.notDeepEqual(after.derived[kind], before.derived[kind]);
    const action = transition === activate ? "activate" : "resuspend";
    const line = `C1_VERSION_MISMATCH action=${action} revision=${before.revision} actor=postgres derived={${kind}}`;
    assert.ok(readLog().includes(line), "Database log must survive rollback for " + kind);
  } finally {
    await writer`rollback`;
    await outcome;
    writer.release();
    cut.release();
  }
}

export async function checkTransitions(db, { as, reconcileFixture, snapshot, readLog }) {
  const first = await version(db);
  await assert.rejects(suspend(db, first), { code: "55000" });
  for (const [kind, statement] of [
    ["reservation", "update payout_reservations set gross_cents=50001 where id=fixture_id('res1')"],
    ["task", "update op_tasks set amount=145 where payout_reservation_id=fixture_id('res3')"],
    [
      "expense",
      "update property_expenses set amount_cents=120 where implementation_id=fixture_id('d')",
    ],
    [
      "adjustment",
      `insert into payout_reservation_adjustments
       (reservation_id,implementation_id,competence,field,previous_cents,previous_missing,new_cents,reason,created_by)
       select id,implementation_id,to_char(checkin_date,'YYYY-MM'),'gross',50000,false,50001,'Teste',fixture_id('finance')
       from payout_reservations where id=fixture_id('res1')`,
    ],
    [
      "transfer",
      `insert into payout_transfers (implementation_id,competence,paid_on,amount_cents)
       values(fixture_id('d'),'2024-05','2024-05-17',505)`,
    ],
  ]) {
    await staleAfterCommit(db, activate, kind, statement, readLog);
  }
  assert.equal((await db`select count(*)::int as n from c1.changes`)[0].n, 0);
  // An unrelated property does not invalidate the reviewed pair.
  const approved = await version(db);
  await db`insert into property_expenses(implementation_id,amount_cents,description,occurred_on)
    values(fixture_id('ok2'),777,'Teste',current_date)`;
  assert.deepEqual(await version(db), approved);
  await activate(db, approved);
  const active = await version(db);
  assert.equal(active.derived.reservation.n, 7);
  assert.equal(active.derived.task.n, 5);
  assert.equal(active.derived.expense.n, 2);
  await reconcileFixture(db);
  await assert.rejects(deactivate(db, active), { code: "40001" });
  const corrected = await version(db);
  await deactivate(db, corrected);
  const pending = await version(db);
  await assert.rejects(suspend(db, pending), { code: "55000" });
  // Mimic a late edit by an out-of-band reconciler. The whole scenario rolls back.
  await assert.rejects(
    db.begin(async (tx) => {
      await tx`update c1.control set resume_pending=false`;
      await tx`update op_tasks set amount=146 where payout_reservation_id=fixture_id('res3')`;
      await tx`update c1.control set resume_pending=true`;
      await resume(tx, pending);
    }),
    { code: "40001" },
  );
  assert.ok(
    readLog().includes(
      "C1_VERSION_MISMATCH action=resume revision=2 actor=postgres derived={task}",
    ),
  );
  await resume(db, pending);
  const resumed = await version(db);
  assert.equal(resumed.state.external_hold, true);
  await assert.rejects(activate(db, resumed), { code: "55000" });
  await assert.rejects(suspend(db, pending), { code: "40001" });
  await assert.rejects(db`select c1.resuspend(' ',c1.scope_version())`, { code: "22023" });
  for (const role of ["service_role", "super_admin", "admin", "finance", "operations", "anon"]) {
    await assert.rejects(
      as(db, role, (tx) => suspend(tx, resumed)),
      { code: "42501" },
    );
  }
  // Model catalog drift inside disposable rollback-only transactions. The
  // external guard would normally prevent the identity change itself.
  for (const statement of [
    "update implementation_projects set code='IMP-99999' where id=fixture_id('d')",
    "update implementation_projects set operational_status='implantacao' where id=fixture_id('a')",
    "update implementation_projects set core_property_id=fixture_id('core-a') where id=fixture_id('ok3')",
  ]) {
    await assert.rejects(
      db.begin(async (tx) => {
        await tx`update c1.control set external_hold=false`;
        if (statement.includes("ok3")) {
          await tx`update implementation_projects set core_property_id=null where id=fixture_id('a')`;
        }
        await tx.unsafe(statement);
        await tx`update c1.control set external_hold=true`;
        if (statement.includes("ok3")) {
          assert.equal((await tx`select cardinality(c1.projects()) as n`)[0].n, 3);
        }
        await suspend(tx, await version(tx));
      }),
      { code: "55000", message: /Escopo C1 divergente/ },
    );
  }

  await staleAfterCommit(
    db,
    suspend,
    "task",
    "update op_tasks set amount=147 where payout_reservation_id=fixture_id('res3')",
    readLog,
  );
  const refreshed = await version(db);
  const before = await snapshot(db);
  await suspend(db, refreshed);
  const held = await version(db);
  assert.ok(held.state.active && held.state.external_hold && !held.state.resume_pending);
  assert.equal(held.state.baseline, active.state.baseline);
  assert.deepEqual(held.projects, corrected.projects);
  assert.deepEqual(await snapshot(db), before);
  await assert.rejects(suspend(db, held), { code: "55000" });
  for (const project of ["a", "d"]) {
    await assert.rejects(
      db`update payout_reservations set gross_cents=0 where implementation_id=fixture_id(${project})`,
      { code: "42501" },
    );
    await assert.rejects(
      db`insert into payout_transfers(implementation_id,competence,paid_on,amount_cents)
      values(fixture_id(${project}),'2025-03',current_date,99)`,
      { code: "42501" },
    );
  }
  const free =
    await db`update property_expenses set amount_cents=778 where implementation_id=fixture_id('ok2')`;
  assert.equal(free.count, 1);
  const [history] =
    await db`select changed_by,reason,scope_version from c1.changes where event='resuspend'`;
  assert.deepEqual(history, {
    changed_by: "postgres",
    reason: "Incidente de teste",
    scope_version: refreshed,
  });
  await deactivate(db, held);
  // A new signature alone cannot legitimize an incident that changed a task.
  await assert.rejects(resume(db, await version(db)), {
    code: "55000",
    message: /Continuidade C1 inconclusiva/,
  });
  const [state] = await db`select c1.is_active() as held,c1.external_hold() as retained`;
  assert.deepEqual(state, { held: true, retained: true });
  console.log(
    "ok - 5 derived-only commits and a concurrent resuspension audited, corrected pair held, original baseline retained",
  );
}
