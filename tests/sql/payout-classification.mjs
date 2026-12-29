// Synthetic, in-memory PostgreSQL only. From repository root with @electric-sql/pglite available.
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const db = new PGlite();
const read = (name) => readFileSync("drizzle/migrations/" + name + ".sql", "utf8");
const project = "11111111-1111-4111-8111-111111111111";
const actor = "22222222-2222-4222-8222-222222222222";
const booking = "33333333-3333-4333-8333-333333333333";
const other = "44444444-4444-4444-8444-444444444444";
const sql = (query) => db.exec(query);
const first = async (query) => (await db.query(query)).rows[0];
const reason = "Conferência de extrato simulado";
const rpc = "public.admin_adjust_payout_amounts(uuid,jsonb,jsonb,text)";
const adjust = async (amounts, confirm = amounts, why = reason, id = booking) =>
  (
    await db.query("select public.admin_adjust_payout_amounts($1,$2,$3,$4) result", [
      id,
      JSON.stringify(amounts),
      JSON.stringify(confirm),
      why,
    ])
  ).rows[0].result.changed;
const audit = async () =>
  (
    await db.query(
      `select field,previous_cents::int,previous_missing,new_cents::int,reason,created_by from payout_reservation_adjustments order by field`,
    )
  ).rows;
const current = () =>
  first(
    `select missing_amounts,manual_amounts,gross_cents::int,cleaning_cents::int,platform_fee_cents::int,updated_at::text from payout_reservations where id='${booking}'`,
  );

try {
  await sql(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('app.actor',true),'')::uuid $$;
    create type public.admin_role as enum ('admin','super_admin','finance','operations');
    create function public.has_admin_role(variadic roles public.admin_role[]) returns boolean language sql as $$
      select current_setting('app.role',true)=any(roles::text[])
    $$;
    create table admin_profiles(id uuid primary key, full_name text);
    insert into admin_profiles values ('${actor}','Equipe simulada');
    create table implementation_projects(id uuid primary key,owner_id uuid,core_property_id uuid,status text);
    create table implementation_contract_conditions(implementation_id uuid,administration_fee numeric,payout_mode text,updated_at timestamptz);
    create table owner_records(id uuid,name text);
    create table owner_payout_accounts(implementation_id uuid,account_holder text,pix_type text,pix_key text);
    create table owner_onboarding_profiles(implementation_id uuid,city text);
    insert into implementation_projects values ('${project}','${actor}','${actor}','ativo');
    insert into owner_records values ('${actor}','Titular simulado');
    insert into owner_payout_accounts values ('${project}','Simulado','aleatoria','teste');
    insert into implementation_contract_conditions values ('${project}',20,'day10_report',now());
    set app.role='finance'; set app.actor='${actor}';
    ${read("0084_payout_statements")}
    ${read("0085_payout_reservations_central_id")}
    ${read("0086_payout_missing_amounts")}
    ${read("0087_payout_pix_receipts").split("CREATE FUNCTION public.admin_payout_context")[0]}
    ${read("0090_payout_manual_amounts")}
    ${read("0091_payout_manual_amounts_fix_profile")}
    ${read("0112_payout_guest_document")}
    ${read("0114_payout_closing_items")}
    ${read("0116_payout_flow_confirmations")}
    ${read("0117_payout_receipt_revisions")}
    grant execute on function public.admin_adjust_payout_amounts(uuid,jsonb,jsonb,text) to service_role;
    insert into payout_reservations(id,implementation_id,channel,reservation_code,guest_name,checkin_date,checkout_date,gross_cents,missing_amounts,manual_amounts)
    values ('${booking}','${project}','airbnb','RES-A','Teste','2026-12-11','2026-12-14',100000,
      '{classify:cleaning,classify:platform_fee,identity_pending,inconsistent,payout_flow_pending,classify:gross}', '{gross}'),
      ('${other}','${project}','direta','RES-B','Teste','2027-01-01','2027-01-04',200000,'{cleaning,platform_fee}','{}');
    set role authenticated;
  `);
  const cleaning = { cleaning: 0 };
  // Before 0120 the RPC ignored a zero unchanged in cents even if unclassified.
  assert.equal(await adjust(cleaning), 0);
  const before = await current();
  await sql(
    `reset role; ${read("0120_payout_classification_confirmation")} set role authenticated;`,
  );
  assert.deepEqual(await current(), before);
  assert.deepEqual(await audit(), []);
  for (const role of ["anon", "service_role", "authenticated"]) {
    const grant = await first(`select has_function_privilege('${role}','${rpc}','execute') ok`);
    assert.equal(grant.ok, role !== "anon");
  }
  await sql("set role anon");
  await assert.rejects(adjust(cleaning), /permission denied/);
  await sql("reset role; set role authenticated; set app.role='operations'");
  await assert.rejects(adjust(cleaning), /permissão/);
  await sql("set app.role='none'");
  await assert.rejects(adjust(cleaning), /permissão/);
  await sql("set app.role='finance'; set app.actor=''");
  await assert.rejects(adjust(cleaning), /permissão/);
  await sql(`set app.actor='${actor}'`);
  for (const why of [null, "", "sim", "         ", "A".repeat(501)]) {
    await assert.rejects(adjust(cleaning, cleaning, why), /motivo/);
  }
  for (const confirm of [null, {}, { cleaning: 1 }, { cleaning: 0, gross: 1 }]) {
    await assert.rejects(adjust(cleaning, confirm), /confirmação/);
  }
  for (const amounts of [
    {},
    null,
    [],
    { owner_direct: 10 },
    { cleaning: null },
    { cleaning: "0" },
    { cleaning: -1 },
    { cleaning: 0.4 },
    { cleaning: 100000001 },
    { cleaning: 100, invalid_field: 0 },
  ]) {
    await assert.rejects(adjust(amounts));
  }
  assert.deepEqual(await current(), before);
  assert.deepEqual(await audit(), []);
  assert.equal(await adjust(cleaning), 1);
  assert.deepEqual(await audit(), [
    {
      field: "cleaning",
      previous_cents: 0,
      previous_missing: false,
      new_cents: 0,
      reason,
      created_by: actor,
    },
  ]);
  const confirmed = await current();
  assert.deepEqual(confirmed.missing_amounts, [
    "classify:platform_fee",
    "identity_pending",
    "inconsistent",
    "payout_flow_pending",
    "classify:gross",
  ]);
  assert.deepEqual(confirmed.manual_amounts, ["gross", "cleaning"]);
  assert.equal(confirmed.gross_cents, 100000);
  assert.equal(confirmed.cleaning_cents, 0);
  assert.equal(await adjust(cleaning), 0);
  assert.deepEqual(await current(), confirmed);
  assert.equal((await audit()).length, 1);
  await sql("set app.role='admin'");
  assert.equal(await adjust({ platform_fee: 0 }), 1);
  assert.deepEqual((await current()).missing_amounts, [
    "identity_pending",
    "inconsistent",
    "payout_flow_pending",
    "classify:gross",
  ]);
  await assert.rejects(first(`select admin_prepare_payout('${project}','2026-12')`), /Complete/);
  assert.equal(await adjust({ platform_fee: 2000 }), 1);
  assert.deepEqual((await current()).manual_amounts, ["gross", "cleaning", "platform_fee"]);
  assert.equal((await current()).platform_fee_cents, 2000);
  await sql("set app.role='super_admin'");
  const both = { cleaning: 0, platform_fee: 0 };
  assert.equal(await adjust(both, both, reason, other), 2);
  const fromMissing = (await audit()).filter((x) => x.previous_missing);
  assert.equal(fromMissing.length, 2);
  assert.ok(fromMissing.every((x) => x.previous_cents === null && x.new_cents === 0));
  await assert.rejects(
    sql("update payout_reservation_adjustments set new_cents=2"),
    /permission denied/,
  );
  await assert.rejects(sql("delete from payout_reservation_adjustments"), /permission denied/);
  const basis = await first(
    `select admin_prepare_payout('${project}','2027-01')->>'amount_cents' amount`,
  );
  assert.equal(basis.amount, "160000");
  const correction = { cleaning: 20000 };
  await assert.rejects(adjust(correction, correction, reason, other), /Pix em aberto/);
  // An open payment request on the same property must not block another month.
  assert.equal(await adjust(correction), 1);
  await sql(
    "reset role;update payout_payment_requests set expires_at=now()-interval '1 minute';set role authenticated",
  );
  assert.equal(await adjust(correction, correction, reason, other), 1);
  const history = await audit();
  await sql(`insert into payout_transfers(implementation_id,competence,paid_on,amount_cents)
    values ('${project}','2027-01','2027-02-01',144000)`);
  await assert.rejects(adjust(cleaning, cleaning, reason, other), /repasse registrado/);
  assert.deepEqual(await audit(), history);
  console.log("OK · classificação, histórico e proteções de repasse em PostgreSQL sintético");
} finally {
  await db.close();
}
