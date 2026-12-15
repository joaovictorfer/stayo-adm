// Only the disposable database initialized by tests/sql/c1.mjs can run this probe.
import assert from "node:assert/strict";

const project = ["implementation_id", "fixture_id('a')"];
const reservation = ["reservation_id", "fixture_id('res3')"];
const task = [
  "task_id",
  "(select id from public.op_tasks where implementation_id=fixture_id('a') limit 1)",
];
// Deliberately independent of the SQL installation list. Adding or removing a
// relation must lead to an explicit review of the matrix and of the test.
const probes = {
  implementation_projects: ["id", "fixture_id('a')"],
  implementation_owners: project,
  implementation_contract_conditions: project,
  owner_records: ["id", "fixture_id('person')"],
  owner_payout_accounts: project,
  owner_workspace_links: project,
  owner_portal_invitations: project,
  owner_intake_links: project,
  proposal_share_links: project,
  implementation_field_links: project,
  implementation_survey_links: project,
  portal_visibility_releases: project,
  payout_reservations: ["central_reservation_id", "fixture_id('central3')"],
  payout_reservation_adjustments: reservation,
  property_expenses: project,
  payout_transfers: project,
  payout_payment_requests: project,
  op_tasks: ["payout_reservation_id", "fixture_id('res3')"],
  op_task_team: task,
  op_task_checklist: task,
  op_reservation_preparation: reservation,
  op_expenses: task,
  initial_charges: project,
  stayo_charges: project,
  stayo_charge_payments: ["charge_id", "fixture_id('charge')"],
  owner_tasks: project,
  attachments: ["inspection_id", "fixture_id('inspection')"],
  implementation_inspections: project,
  property_history_cases: project,
  property_history_events: ["case_id", "fixture_id('case')"],
  implementation_timeline_steps: project,
  implementation_timeline_updates: project,
};

// pg_trigger bits for row BEFORE INSERT/UPDATE/DELETE, row AFTER INSERT/UPDATE,
// and statement BEFORE TRUNCATE. The latter applies even to empty relations.
const events = { c1_before_write: 31, c1_after_write: 21, c1_before_truncate: 34 };

async function assertVeto(tx, query, label) {
  await assert.rejects(
    tx.savepoint(async (nested) => {
      await nested.unsafe(query);
    }),
    { code: "42501", message: "Vínculo em revisão" },
    label,
  );
}

export async function checkMatrix(db) {
  const [context] = await db`select current_setting('data_directory') like '/tmp/stayo-c1-%/data'
    and current_setting('listen_addresses')='127.0.0.1'
    and to_regprocedure('public.fixture_id(text)') is not null as isolated`;
  assert.equal(context.isolated, true);
  const entries = await db`select r.relname,t.tgname,t.tgtype,t.tgenabled,
    t.tgqual is null and cardinality(t.tgattr::smallint[])=0 as unrestricted,
    pg_get_triggerdef(t.oid) as definition
    from pg_trigger t join pg_class r on r.oid=t.tgrelid
    where r.relnamespace='public'::regnamespace and t.tgfoid='c1.write_guard()'::regprocedure`;
  assert.equal(Object.keys(probes).length, 32);
  assert.equal(entries.length, 96);
  const discard = Error("rollback matrix");
  await assert.rejects(
    db.begin(async (tx) => {
      await tx`select c1.set_active(true,'Matriz sintética',c1.scope_version())`;
      for (const [table, [column, expression]] of Object.entries(probes)) {
        const hooks = entries.filter((row) => row.relname === table);
        assert.equal(hooks.length, 3, table);
        const values = `(${column}) values(${expression})`;
        // Inserts hit the actual protected table. Reject generic ACL, defaults,
        // not-null or uniqueness failures as insufficient evidence.
        await assertVeto(tx, `insert into public.${table}${values}`, `${table}.before`);
        // A veto by BEFORE prevents the other two paths from being observed in a
        // real insert. Exercise their exact declarations on an empty temporary
        // copy of the same row shape, never disabling a guard on a business table.
        await tx.unsafe(
          `create temp table ${table} on commit drop as table public.${table} with no data`,
        );
        for (const [name, mask] of Object.entries(events)) {
          const hook = hooks.find((r) => r.tgname === name);
          assert.equal(hook?.tgtype, mask, `${table}.${name}`);
          assert.equal(hook.tgenabled, "O");
          assert.equal(hook.unrestricted, true);
          if (name === "c1_before_write") continue;
          const original = ` ON public.${table} `;
          assert.ok(hook.definition.includes(original));
          await tx.unsafe(hook.definition.replace(original, ` ON pg_temp.${table} `));
        }
        await assertVeto(tx, `insert into pg_temp.${table}${values}`, `${table}.after`);
        await assertVeto(tx, `truncate table pg_temp.${table}`, `${table}.truncate`);
      }
      throw discard;
    }),
    (error) => error === discard,
  );
  console.log(
    "C1 matrix - 96 trigger definitions, 32 direct BEFORE vetoes and 64 AFTER/TRUNCATE vetoes on temporary copies",
  );
}
