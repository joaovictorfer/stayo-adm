import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

const team =
  "jsonb_build_array(jsonb_build_object('staff_id',fixture_id('new-person'),'share',100,'is_lead',true))";
const cases = [
  [
    "saveTeam",
    "op_task_team:DELETE",
    "operations",
    `select c1_save_team(fixture_id('team-task'),${team},false)`,
  ],
  [
    "applyTemplate",
    "op_task_checklist:DELETE",
    "operations",
    "select c1_apply_template(fixture_id('template-task'),fixture_id('new-template'))",
  ],
  [
    "markClean",
    "op_tasks:UPDATE",
    "operations",
    "select c1_mark_clean(fixture_id('a'),fixture_id('new-person'),'2099-11-01',80)",
  ],
  [
    "assignRoutine",
    "op_task_team:INSERT",
    "operations",
    `select c1_save_team(fixture_id('team-task'),${team},true)`,
  ],
  [
    "confirmCharge",
    "stayo_charge_payments:UPDATE",
    "service_role",
    "select c1_confirm_charge(fixture_id('charge'),fixture_id('payment'),'synthetic-payment',1100)",
  ],
];

async function witness(db) {
  const [row] = await db`select
    (select jsonb_agg(t order by id) from op_tasks t) as tasks,
    (select jsonb_agg(t order by id) from op_task_team t) as team,
    (select jsonb_agg(t order by id) from op_task_checklist t) as checklist,
    (select jsonb_agg(t order by id) from op_expenses t) as expenses,
    (select jsonb_agg(t order by id) from stayo_charge_payments t) as payments,
    (select jsonb_agg(t order by id) from stayo_charges t) as charges,
    (select jsonb_agg(t order by id) from attachments t) as files,
    (select jsonb_agg(t order by id) from payout_payment_requests t) as requests`;
  return row;
}

async function waitForBlocked(gate, blocker, outcome) {
  for (let i = 0; i < 120; i++) {
    const [row] = await gate`select pid from pg_stat_activity
      where ${blocker}::int = any(pg_blocking_pids(pid)) limit 1`;
    if (row) return row.pid;
    await Promise.race([
      outcome.then((result) => {
        throw result ?? new Error("Missing lock");
      }),
      wait(10),
    ]);
  }
  assert.fail("The next stage did not wait for its predecessor");
}

// A fixture-only trigger stops the real RPC after its first mutation. A separate
// connection attempts activation while a third checks actual blocking PIDs.
// Inject a late failure, then roll back the now-unblocked activation.
async function race(db, as, flip, [name, stage, role, command]) {
  const gate = await db.reserve();
  const cut = await db.reserve();
  let work, activation;
  try {
    const [{ pid }] = await gate`select pg_backend_pid() as pid,pg_advisory_lock(70025,33)`;
    work = as(db, role, async (tx) => {
      await tx`select set_config('fixture.stage',${stage},true)`;
      await tx.unsafe(command);
    }).then(
      () => null,
      (e) => e,
    );
    const writerPid = await waitForBlocked(gate, pid, work);
    await cut`begin`;
    activation = flip(cut, true).then(
      () => null,
      (e) => e,
    );
    await waitForBlocked(gate, writerPid, activation);
    await gate`select pg_advisory_unlock(70025,33)`;
    assert.equal((await work)?.message, "C1 synthetic interruption", name);
    assert.equal(await activation, null, name);
  } finally {
    await gate`select pg_advisory_unlock_all()`;
    await Promise.all([work, activation]);
    await cut`rollback`;
    cut.release();
    gate.release();
  }
}

export async function checkAtomic(db, { as, flip }) {
  await db
    .unsafe(
      `
    INSERT INTO op_staff(id,name) VALUES(fixture_id('new-person'),'Equipe B');
    INSERT INTO op_tasks(id,title,kind,implementation_id,due_date,responsible_name,amount)
      SELECT fixture_id(label),'Teste','limpeza',fixture_id('a'),deadline,'Anterior',40
      FROM (VALUES ('team-task','2099-11-01'::date),('template-task','2099-12-01')) x(label,deadline);
    INSERT INTO op_task_team(task_id,staff_id,is_lead) VALUES (fixture_id('team-task'),fixture_id('staff'),true);
    INSERT INTO op_checklist_templates(id,name,task_type) VALUES(fixture_id('new-template'),'Ativo','cleaning');
    INSERT INTO op_checklist_template_items(template_id,label) VALUES(fixture_id('new-template'),'Depois');
    INSERT INTO op_task_checklist(id,task_id,label) VALUES(fixture_id('old-item'),fixture_id('template-task'),'Antes');
    INSERT INTO op_expenses(id,task_id,implementation_id,description,amount)
      VALUES(fixture_id('keep-expense'),fixture_id('team-task'),fixture_id('a'),'Teste',23);
    INSERT INTO stayo_charge_payments(id,charge_id,method,amount_cents,provider_order_id)
      VALUES(fixture_id('payment'),fixture_id('charge'),'pix',1100,'synthetic-payment');
    CREATE FUNCTION public.fixture_interrupt() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF current_setting('fixture.stage',true) = TG_TABLE_NAME||':'||TG_OP THEN
        PERFORM pg_advisory_xact_lock(70025,33);
        RAISE EXCEPTION 'C1 synthetic interruption';
      END IF;
      RETURN NULL;
    END $$;
    CREATE TRIGGER fixture_interrupt AFTER UPDATE ON op_tasks FOR EACH ROW EXECUTE FUNCTION fixture_interrupt();
    CREATE TRIGGER fixture_interrupt AFTER DELETE OR INSERT ON op_task_team FOR EACH ROW EXECUTE FUNCTION fixture_interrupt();
    CREATE TRIGGER fixture_interrupt AFTER DELETE ON op_task_checklist FOR EACH ROW EXECUTE FUNCTION fixture_interrupt();
    CREATE TRIGGER fixture_interrupt AFTER UPDATE ON stayo_charge_payments FOR EACH ROW EXECUTE FUNCTION fixture_interrupt();
  `,
    )
    .simple();
  const before = await witness(db);
  const discard = Error("rollback test");
  for (const test of cases) {
    await race(db, as, flip, test);
    assert.deepEqual(await witness(db), before, test[0]);
    await assert.rejects(
      as(db, "viewer", (tx) => tx.unsafe(test[3])),
      { code: "42501" },
    );
    // Confirm the operation can actually complete when no interruption occurs.
    await assert.rejects(
      as(db, test[2], async (tx) => {
        await tx.unsafe(test[3]);
        const [row] = await tx.unsafe(
          [
            "select staff_id=fixture_id('new-person') ok from op_task_team where task_id=fixture_id('team-task')",
            "select label='Depois' ok from op_task_checklist where task_id=fixture_id('template-task')",
            "select status='concluida' and amount=80 and responsible_name='Equipe B' ok from op_tasks where id=fixture_id('team-task')",
            "select responsible_name='Equipe B' ok from op_tasks where id=fixture_id('team-task')",
            "select c.paid_amount_cents=1100 and p.status='paid' ok from stayo_charges c join stayo_charge_payments p on p.charge_id=c.id where p.id=fixture_id('payment')",
          ][cases.indexOf(test)],
        );
        assert.equal(row.ok, true);
        throw discard;
      }),
      (err) => err === discard,
    );
  }
  await assert.rejects(
    as(db, "operations", async (tx) => {
      await tx`update op_task_checklist set photo_path='test.jpg' where id=fixture_id('old-item')`;
      await tx.unsafe(cases[1][3]);
    }),
    /checklist_em_uso/,
  );
  await assert.rejects(
    as(db, "finance", (tx) => tx.unsafe(cases[4][3])),
    { code: "42501" },
  );
  const [sources] =
    await db`select fixture_id('person') as owner, fixture_id('owner-task') as owner_task,
    fixture_id('charge') as charge,fixture_id('old-item') as checklist,fixture_id('a') as project,
    (select id from attachments where implementation_id=fixture_id('a') limit 1) as attachment,
    (select id from payout_payment_requests where implementation_id=fixture_id('a') limit 1) as receipt`;
  for (const [kind, id] of Object.entries(sources)) {
    const [{ lease }] = await as(
      db,
      "service_role",
      (tx) => tx`select c1_begin_upload(${kind},${id}) as lease`,
    );
    assert.ok(lease, kind);
    await assert.rejects(
      db.begin((tx) => flip(tx, true)),
      { code: "55000", message: /operações externas/ },
    );
    await as(db, "service_role", (tx) => tx`select c1_end_upload(${lease})`);
  }
  assert.deepEqual(await witness(db), before);
  await db
    .unsafe(
      `
    DROP TRIGGER fixture_interrupt ON op_tasks;
    DROP TRIGGER fixture_interrupt ON op_task_team;
    DROP TRIGGER fixture_interrupt ON op_task_checklist;
    DROP TRIGGER fixture_interrupt ON stayo_charge_payments;
    DROP FUNCTION fixture_interrupt();
    DELETE FROM stayo_charge_payments WHERE id=fixture_id('payment');
    DELETE FROM op_expenses WHERE id=fixture_id('keep-expense');
    DELETE FROM op_tasks WHERE id IN (fixture_id('team-task'),fixture_id('template-task'));
    DELETE FROM op_checklist_templates WHERE id=fixture_id('new-template');
    DELETE FROM op_staff WHERE id=fixture_id('new-person');
  `,
    )
    .simple();
  console.log(
    "C1 atomic - 5 real inter-stage cut attempts serialized, 5 injected rollbacks, 7 in-flight leases rejected",
  );
}
