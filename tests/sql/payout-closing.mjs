// Synthetic PostgreSQL only. Run from the repository root with @electric-sql/pglite available.
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const db = new PGlite();
const read = (name) => readFileSync("drizzle/migrations/" + name + ".sql", "utf8");
const project = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const booking = "33333333-3333-4333-8333-333333333333";
const id = "44444444-4444-4444-8444-444444444444";
const cancel = "55555555-5555-4555-8555-555555555555";
const note = "66666666-6666-4666-8666-666666666666";
const sql = (s) => db.exec(s);
const first = async (s) => (await db.query(s)).rows[0];
const migration = read("0114_payout_closing_items");
try {
  await sql(`
create role authenticated; create role service_role; create role anon;
create schema auth;
create function auth.uid() returns uuid language sql as $$ select '${other}'::uuid $$;
create function public.has_admin_role(variadic roles text[]) returns boolean language sql as $$
  select current_setting('app.role',true)=any(roles)
$$;
create table implementation_projects(id uuid primary key,owner_id uuid,core_property_id uuid,status text);
create table implementation_contract_conditions(implementation_id uuid,administration_fee numeric);
create table owner_records(id uuid,name text);
create table owner_payout_accounts(implementation_id uuid,account_holder text,pix_type text,pix_key text);
create table owner_onboarding_profiles(implementation_id uuid,city text);
insert into implementation_projects values ('${project}','${other}','${other}','ativo'), ('${other}',null,'${project}','ativo');
insert into owner_records values ('${other}','Proprietário simulado');
insert into owner_payout_accounts values ('${project}','Teste','aleatoria','simulada');
insert into implementation_contract_conditions values ('${project}',20);
set app.role='finance';
${read("0084_payout_statements")}
alter table payout_reservations add column central_reservation_id uuid, add column missing_amounts text[] default '{}',add column manual_amounts text[] default '{}',add column guest_document text;
${read("0087_payout_pix_receipts").split("CREATE FUNCTION public.admin_payout_context")[0]}
insert into payout_reservations(id,implementation_id,channel,payout_flow,reservation_code,guest_name,checkin_date,checkout_date,gross_cents,owner_direct_cents)
values ('${booking}','${project}','airbnb','platform_auto','RES-1','Teste','2026-10-11','2026-10-14',100000,80000);
${migration}
set role authenticated;
`);
  const add = (item, rev, source, kind, amount, options = {}) =>
    db.query("select admin_save_payout_item($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)", [
      item,
      rev,
      options.project ?? project,
      source,
      options.code ?? (source ? "RES-1" : "CANCEL-1"),
      "2026-10-11",
      kind,
      kind === "extension" ? 2 : 0,
      amount,
      options.rate ?? 20,
      options.note ?? "Detalhe",
      "Conferido no extrato",
      options.void ?? false,
      options.confirm ?? amount,
    ]);
  const balance = async () =>
    Number(
      (await first(`select admin_prepare_payout('${project}','2026-10')->>'amount_cents' amount`))
        .amount,
    );
  const count = async () => Number((await first("select count(*) n from payout_statement_rows")).n);
  await assert.rejects(add(id, 0, booking, "extra", 15000, { project: other }), /origem/);
  await assert.rejects(add(id, 0, booking, "extension", 15000, { confirm: 100 }), /valores/);
  await assert.rejects(add(id, 0, booking, "no_show", 15000), /direto/);
  await add(id, 0, booking, "extension", 15000);
  assert.equal(await count(), 2);
  assert.equal(await balance(), 12000);
  await assert.rejects(add(id, 0, booking, "extension", 15000), /alterado/);
  await assert.rejects(add(cancel, 0, booking, "extension", 15000), /duplicado/);
  await add(id, 1, booking, "extension", 16000, { rate: 25 });
  assert.equal(await balance(), 12000);
  await add(note, 0, booking, "note", 0, { note: "[statement-excluded] [admin-pct:100]" });
  assert.equal(await count(), 2);
  assert.equal(await balance(), 12000);
  const noShow = "77777777-7777-4777-8777-777777777777";
  const otherBooking = "88888888-8888-4888-8888-888888888888";
  await sql(`insert into payout_reservations(id,implementation_id,channel,payout_flow,reservation_code,guest_name,checkin_date,checkout_date,gross_cents)
   values ('${otherBooking}','${project}','direta','stayo','RES-2','Teste','2026-10-11','2026-10-14',300000)`);
  await assert.rejects(balance(), /sobrepostas/);
  await add(noShow, 0, otherBooking, "no_show", 25000, { rate: 19.99, code: "RES-2" });
  assert.equal(await balance(), 12000 + 20002);
  await add(noShow, 1, otherBooking, "no_show", 25000, { rate: 19.99, code: "RES-2", void: true });
  await sql(
    `update payout_reservations set notes='[statement-excluded]' where id='${otherBooking}'`,
  );
  await add(cancel, 0, null, "cancellation", 10001, { rate: 0 });
  assert.equal(await balance(), 22001);
  await add(cancel, 1, null, "cancellation", 10001, { rate: 0, void: true });
  assert.equal(await balance(), 12000);
  assert.equal((await first("select count(*) n from payout_reservations")).n, 2);
  await sql("set app.role='operations'");
  assert.equal(await count(), 0);
  await assert.rejects(add(id, 2, booking, "extension", 15000), /restrito/);
  assert.equal(
    (await db.query("update payout_reservations set gross_cents=1 returning id")).rows.length,
    0,
  );
  await sql("set app.role='none'");
  assert.equal(await count(), 0);
  await sql("set role anon");
  await assert.rejects(db.query("select * from payout_statement_rows"), /permission denied/);
  await sql("reset role;set role authenticated;set app.role='finance'");
  await sql(
    `insert into payout_transfers(implementation_id,competence,paid_on,amount_cents,method) values('${project}','2026-10','2026-11-10',12000,'pix')`,
  );
  await assert.rejects(add(id, 2, booking, "extension", 19000), /repasse registrado/);
  await assert.rejects(sql("update payout_reservations set gross_cents=50"), /repasse registrado/);
  await sql("set app.role='operations'");
  await assert.rejects(
    sql(
      `insert into property_expenses(implementation_id,occurred_on,category,description,amount_cents) values('${project}','2026-10-12','outro','Encerrado',500)`,
    ),
    /repasse registrado/,
  );
  await sql("set app.role='finance'");
  await sql(
    `insert into property_expenses(implementation_id,occurred_on,category,description,amount_cents) values('${project}','2026-11-12','outro','Aberto',500)`,
  );
  await assert.rejects(
    sql("update property_expenses set occurred_on='2026-10-12'"),
    /repasse registrado/,
  );
  await sql("delete from property_expenses where description='Aberto'");
  console.log("OK · synthetic closing, isolation, paid months and payment basis");
} finally {
  await db.close();
}
