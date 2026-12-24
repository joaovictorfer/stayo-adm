// PostgreSQL 17 + pgcrypto. Na raiz: PATH="$(pg_config --bindir):$PATH" node tests/sql/portal-pilot.mjs
// Sem URL externa, banco preexistente, contatos, dados de hóspedes ou chamadas ao Core.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import postgres from "postgres";

const root = mkdtempSync("/tmp/stayo-pilot-");
const run = (name, ...args) =>
  execFileSync(name, ["-D", root + "/data", ...args], {
    env: { PATH: process.env.PATH, LC_ALL: "C" },
  });
const port = randomInt(49152, 65535);
const password = randomUUID();
writeFileSync(root + "/pw", password + "\n", { mode: 0o600 });
const database = "stayo_pilot_lab_" + randomBytes(12).toString("hex");
const connect = (db = database) =>
  postgres({
    host: "127.0.0.1",
    port,
    user: "postgres",
    password,
    database: db,
    max: 1,
    ssl: false,
    onnotice: () => {},
  });
const setup = connect("postgres");
const sql = connect();
const observer = connect();
const rehearsal = readFileSync("docs/proposals/portal-pilot/rehearsal.sql", "utf8");
let started = false;
const check = async () => {
  const [row] = await sql`select local_revision,source_revision,catalog_revision,
   (select count(*)::int from pilot_lab.audit_logs) as audit from pg_temp.pilot_state`;
  return row;
};
let failures = 0;
async function blocked(change, expected) {
  const before = await check();
  await assert.rejects(
    sql.begin(async (tx) => {
      await tx.unsafe(change);
      try {
        await tx.unsafe(rehearsal);
      } catch (error) {
        assert.match(error.message, expected);
        throw new Error("recusa esperada");
      }
      assert.fail("O cenário deveria ter sido recusado");
    }),
    /^Error: recusa esperada$/,
  );
  assert.deepEqual(await check(), before);
  failures++;
}
// Usa o DDL das versões do Admin no namespace exclusivo do ensaio. Recortes
// excluem dados de seed, Storage e RPCs que não participam da transição.
async function model(file, end) {
  let ddl = readFileSync(file + ".sql", "utf8");
  if (end) {
    assert.ok(ddl.includes(end), file);
    ddl = ddl.slice(0, ddl.indexOf(end));
  }
  ddl = ddl
    .replace(/\bpublic\./gi, "pilot_lab.")
    .replace(/(search_path\s*=\s*)public\b/gi, "$1pilot_lab");
  await sql.unsafe(ddl);
}
try {
  run(
    "initdb",
    "-U",
    "postgres",
    "--no-locale",
    "--encoding=UTF8",
    "--auth=scram-sha-256",
    "--pwfile",
    root + "/pw",
  );
  run("pg_ctl", "-l", root + "/pg.log", "-o", `-F -p ${port} -h 127.0.0.1 -k ''`, "-w", "start");
  started = true;
  await assert.rejects(setup.unsafe(rehearsal), /laboratório sintético obrigatório/);
  await setup.unsafe('create database "' + database + '"');
  await sql.unsafe(`
    create schema pilot_lab;
    set search_path=pilot_lab,pg_catalog;
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql as $$select null::uuid$$;
  `);
  for (const file of [
    "0001_admin_foundation",
    "0002_owner_records",
    "0009_implementation_projects",
    "0004_owner_portal_invitations",
  ]) {
    await model("supabase/migrations/" + file);
  }
  await model("supabase/migrations/0013_owner_auth", "-- RLS de leitura do PRÓPRIO");
  for (const [file, end] of [
    ["0071_stayo_charges", "CREATE FUNCTION public.stayo_charge_dto"],
    ["0075_stayo_charge_payments", "CREATE OR REPLACE FUNCTION public.stayo_charge_dto"],
    ["0082_migration"],
    ["0084_payout_statements"],
    ["0085_payout_reservations_central_id"],
    ["0086_payout_missing_amounts"],
    ["0087_payout_pix_receipts", "CREATE FUNCTION public.admin_payout_context"],
    ["0090_payout_manual_amounts", "CREATE OR REPLACE FUNCTION public.admin_adjust_payout_amounts"],
    ["0096_property_operational_classification"],
    ["0097_preserve_unclassified_property_records"],
    [
      "0098_owner_workspace_readonly_links",
      "CREATE OR REPLACE FUNCTION public.admin_publish_owner_workspace",
    ],
    ["0100_op_rules_checklists", "INSERT INTO public.op_checklist_templates"],
    ["0101_create_op_tasks"],
    ["0102_op_execution_team_myday", "-- Link Meu Dia"],
    ["0103_op_expenses", 'CREATE POLICY "op task photos finance insert"'],
    ["0105_cleaning_routines_from_reservations"],
    ["0106_routine_only_for_upcoming_checkouts"],
    ["0109_operational_cleaning_schedule"],
    ["0110_reservation_preparation_checklist"],
    ["0112_payout_guest_document"],
  ])
    await model("drizzle/migrations/" + file, end);
  await sql.unsafe(`
    -- Projeção mínima de participação. O ensaio não confere titularidade.
    create table implementation_owners (implementation_id uuid references implementation_projects,owner_id uuid references owner_records, role text);
    create unique index synthetic_run on audit_logs(request_id);
    insert into owner_records(name) values ('A'),('B');
    insert into implementation_projects(id,code,status,operational_status,owner_id,core_property_id,unit)
    values ('e5c7fbb5-fc64-447a-b2af-01817517c57b','IMP-00015','ativo','operacao',(select id from owner_records where name='A'),'8a63f56b-9d47-4c25-809f-6bf54f0b1d9a','306'),
           ('aa6bcfe3-daff-48a8-b5da-7968fcb68e50','IMP-00023','ativo','operacao',(select id from owner_records where name='B'),'828b38a7-9250-48f5-9633-6f11b4183015','206'),
           (gen_random_uuid(),'IMP-00024','em_implantacao','implantacao',null,null,'106'),
           (gen_random_uuid(),'IMP-00007','prospect','nao_classificado',null,gen_random_uuid(),null),
           (gen_random_uuid(),'TEST-19','ativo','operacao',null,gen_random_uuid(),null);

    -- A amostra sintética conserva o desenho Nov/Dez/Jan. O ano recua se
    -- necessário para que as duas saídas de novembro já tenham passado.
    create temp table pilot_origin as
    with anchor as (select least(2026, extract(year from ((now() at time zone 'America/Sao_Paulo')::date-interval '11 months'))::int) y)
    select gen_random_uuid() central_reservation_id, case when n<=3 then
      '8a63f56b-9d47-4c25-809f-6bf54f0b1d9a'::uuid else '828b38a7-9250-48f5-9633-6f11b4183015'::uuid end property_id,
      make_date(y+(m=1)::int,m,d) checkin_date, make_date(y+(m=1)::int,m,d)+len checkout_date,
      false is_block,false financial_only,false finance_excluded,null::uuid merged_into_reservation_id,
      'confirmed'::text reservation_status,true reviewed,n
    from anchor cross join(values (1,11,3,2),(2,12,30,4),(3,12,20,3),(4,11,9,2),(5,12,22,4),(6,1,4,2),(7,1,14,3)) v(n,m,d,len);

    insert into payout_reservations(implementation_id,central_reservation_id,channel,guest_name,
         checkin_date,checkout_date,gross_cents,cleaning_cents)
    select p.id,m.central_reservation_id,'direta','sintético',m.checkin_date,m.checkout_date,10000+n,1000+n
    from pilot_origin m join implementation_projects p on p.code=case when m.n<=3 then 'IMP-00015' else 'IMP-00023' end;
    -- Completar a fotografia inicial se a data do laboratório já passou pelas
    -- cinco saídas. O gatilho original gera automaticamente as que ainda virão.
    insert into op_tasks(title,implementation_id,due_date,payout_reservation_id)
    select 'Limpeza pós check-out',r.implementation_id,r.checkout_date,r.id
    from payout_reservations r join pilot_origin m using(central_reservation_id)
      where m.n not in (1,4) and not exists(select from op_tasks where payout_reservation_id=r.id);
    insert into property_expenses(implementation_id,occurred_on,description,amount_cents)
      select implementation_id,checkin_date,'revisar',99 from payout_reservations where extract(month from checkin_date)=11;
    insert into op_staff(name) values ('Equipe sintética');

    -- A revisão inclui versão física das linhas. Mesmo desfazer e repetir
    -- uma edição invalida a aprovação. A projeção protegida omite só campos
    -- que podem mudar por esta operação e pelos gatilhos originais.
    create temp view pilot_state as
    with facts as (
      select 'project' kind,p.id,p.xmin::text xid,p.ctid::text pos,to_jsonb(p) row_data,
       case when code in ('IMP-00015','IMP-00023') then to_jsonb(p)-'updated_at'-'core_property_id' else to_jsonb(p) end guarded
        from implementation_projects p
      union all select 'stay',r.id,r.xmin::text,r.ctid::text,to_jsonb(r),to_jsonb(r)-'implementation_id' from payout_reservations r
      union all select 'task',t.id,t.xmin::text,t.ctid::text,to_jsonb(t),to_jsonb(t)-'implementation_id'-'updated_at' from op_tasks t
      union all select 'expense',e.id,e.xmin::text,e.ctid::text,to_jsonb(e),to_jsonb(e) from property_expenses e
      union all select 'owner',o.id,o.xmin::text,o.ctid::text,to_jsonb(o),to_jsonb(o) from owner_records o
    ), catalog as (
      select pg_get_triggerdef(t.oid)||t.tgenabled::text||pg_get_functiondef(t.tgfoid) definition
        from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relnamespace='pilot_lab'::regnamespace and not t.tgisinternal
      union all select pg_get_constraintdef(k.oid)||k.convalidated::text from pg_constraint k
        where k.connamespace='pilot_lab'::regnamespace or k.confrelid in
           (select oid from pg_class where relnamespace='pilot_lab'::regnamespace)
      union all select pg_get_indexdef(i.indexrelid) from pg_index i join pg_class c on c.oid=i.indrelid
        where c.relnamespace='pilot_lab'::regnamespace
    )
    select (select sha256(convert_to(string_agg(definition,'|' order by definition),'UTF8')) from catalog) catalog_revision,
      (select sha256(convert_to(jsonb_agg(to_jsonb(m) order by n)::text,'UTF8')) from pilot_origin m) source_revision,
      sha256(convert_to(jsonb_agg(jsonb_build_array(kind,id,xid,pos,row_data) order by kind,id)::text,'UTF8')) local_revision,
      sha256(convert_to(jsonb_agg(jsonb_build_array(kind,id,guarded) order by kind,id)::text,'UTF8')) protected_rows
      from facts;
    create temp table pilot_lab_guard as select current_database() database_name,pg_backend_pid() pid,
      pg_postmaster_start_time() cluster_started,true approved,clock_timestamp() reviewed_at,gen_random_uuid() run_id,
      source_revision,local_revision,catalog_revision from pilot_state;
  `);

  const p2 = readFileSync("docs/proposals/portal-pilot/preflight-scope.sql", "utf8").replace(
    /\bpublic\./g,
    "pilot_lab.",
  );
  await sql
    .begin(async (tx) => {
      await tx.unsafe(`
      insert into implementation_owners
        select x.id,y.owner_id,'proprietario' from implementation_projects x,implementation_projects y
        where x.code='IMP-00015' and y.code='IMP-00023';
      update payout_reservations set notes='privado', missing_amounts=array['fee']
        where central_reservation_id in (select central_reservation_id from pilot_origin where n=2);
    `);
      const rows = await tx.unsafe(p2);
      assert.deepEqual(
        Array.from(rows, (r) => Number(r.reservas)),
        [3, 4, 0],
      );
      assert.ok(rows.every((r) => r.integral && Number(r.vinculo_ou_data_diverge) === 0));
      for (const key of [
        "principais",
        "outros_cadastros",
        "de_outra_ficha_piloto",
        "com_notas",
        "incompletas",
      ]) {
        assert.equal(Number(rows[0][key]), 1);
      }
      assert.ok(!JSON.stringify(rows).includes("privado"));
      await tx.unsafe(`
        update payout_reservations set notes='[finance-contract:finance-v1.2.0-2026-12-08]',
          missing_amounts=array['inconsistent','identity_pending']
          where central_reservation_id in (select central_reservation_id from pilot_origin where n=3);
        update op_tasks set amount=1 where implementation_id=(select id from implementation_projects where code='IMP-00015');
      `);
      const p3 = readFileSync("docs/proposals/portal-pilot/preflight-markers.sql", "utf8").replace(
        /\bpublic\./g,
        "pilot_lab.",
      );
      const [flags] = await tx.unsafe(p3);
      for (const key of [
        "so_versao",
        "outras_notas",
        "inconsistencias",
        "identidade_pendente_reserva",
        "demais_marcadores",
      ]) {
        assert.equal(Number(flags[key]), 1);
      }
      assert.equal(Number(flags.com_valor), 2);
      assert.ok(!JSON.stringify(flags).includes("privado"));
      throw new Error("desfazer P2");
    })
    .catch((error) => assert.equal(error.message, "desfazer P2"));

  await assert.rejects(observer.unsafe(rehearsal), /laboratório sintético obrigatório/);
  await blocked("update pilot_lab_guard set approved=false", /aprovação/);
  await blocked("update pilot_lab_guard set reviewed_at=now()-interval '11 minutes'", /aprovação/);
  await blocked(
    "alter table implementation_projects alter column core_property_id set default gen_random_uuid(); alter table implementation_projects add constraint must_have_key check(core_property_id is not null) not valid",
    /catálogo/,
  );
  await blocked(
    "update implementation_projects set status='pausado' where code='IMP-00015'",
    /inversão/,
  );
  await blocked(
    "update implementation_projects set core_property_id=gen_random_uuid() where code='IMP-00024'",
    /inversão/,
  );
  await blocked(
    "update implementation_projects set operational_status='implantacao' where code='IMP-00023'",
    /inversão/,
  );
  await blocked(
    "update implementation_projects set core_property_id='179ea1e1-2512-497b-9d3e-05c4c4c15cd8' where code='TEST-19'",
    /inversão/,
  );
  await blocked(
    "update pilot_origin set central_reservation_id=gen_random_uuid() where n=2",
    /origem/,
  );
  await blocked(
    "update pilot_origin set property_id=case n when 3 then (select property_id from pilot_origin where n=5) else (select property_id from pilot_origin where n=3) end where n in(3,5)",
    /origem/,
  );
  await blocked("update pilot_origin set reservation_status='cancelled' where n=1", /origem/);
  await blocked("update pilot_origin set finance_excluded=true where n=1", /origem/);
  await blocked(
    "update pilot_origin set reservation_status='finished' where n=1",
    /revisão obsoleta/,
  );
  await blocked("update payout_reservations set gross_cents=gross_cents", /revisão obsoleta/);
  console.log("OK · laboratório fechado, catálogo e manifesto por chave oficial");
  // P2. Fichas com o mesmo contato local e participante da terceira ficha.
  await blocked(
    `
    update implementation_projects set owner_id=(select id from owner_records where name='A')
       where code='IMP-00023';
    update implementation_projects set owner_id=(select id from owner_records where name='B')
       where code='IMP-00024';
    insert into implementation_owners
       select x.id,y.owner_id,'proprietario' from implementation_projects x,implementation_projects y
       where x.code='IMP-00015' and y.code='IMP-00024';
  `,
    /participação/,
  );
  await blocked(
    "update payout_reservations set missing_amounts=array['inconsistent']",
    /histórico/,
  );
  await blocked("update payout_reservations set notes='marcador'", /histórico/);
  await blocked("update payout_reservations set manual_amounts=array['gross']", /histórico/);
  await blocked(
    "insert into payout_reservation_adjustments(reservation_id,implementation_id,competence,field,previous_missing,new_cents,reason,created_by) select id,implementation_id,to_char(checkin_date,'YYYY-MM'),'gross',false,500,'testes',gen_random_uuid() from payout_reservations limit 1",
    /histórico/,
  );
  await blocked(
    "insert into op_reservation_preparation(reservation_id,item) select id,'limpeza' from payout_reservations limit 1",
    /histórico/,
  );
  await blocked(
    "insert into payout_transfers(implementation_id,competence,paid_on,amount_cents) select implementation_id,'2026-12',current_date,100 from payout_reservations limit 1",
    /histórico/,
  );
  await blocked(
    "insert into payout_payment_requests(implementation_id,competence,amount_cents,snapshot,fingerprint,created_by,receipt_path) select implementation_id,'2026-12',100,'{}','lab',gen_random_uuid(),'lab' from payout_reservations limit 1",
    /histórico/,
  );
  await blocked(
    "insert into owner_workspace_links(implementation_id,owner_id,token_hash,snapshot,created_by) select (select id from implementation_projects where code='TEST-19'),(select id from owner_records limit 1),'synthetic',jsonb_build_object('reservation',id),gen_random_uuid() from payout_reservations limit 1",
    /histórico/,
  );
  await blocked(
    "with u as (insert into auth.users values(gen_random_uuid()) returning id) insert into owner_portal_accounts(id,owner_id) select u.id,o.id from u cross join owner_records o limit 1",
    /histórico/,
  );
  await blocked(
    "insert into owner_portal_invitations(implementation_id,token_hash,expires_at) select id,'synthetic',now()+interval '1 day' from implementation_projects where code='IMP-00015'",
    /histórico/,
  );
  // Cenário C1.3, separado do ensaio elegível. As avulsas não recebem
  // vínculo, atribuição ou token utilizável. Vencimento não prova origem.
  await blocked(
    `insert into stayo_charges(id,draft,snapshot,state,expires_at,history,created_by)
     values (gen_random_uuid(),'{}','{}','open',now()-interval '1 day','[]',gen_random_uuid()),
            (gen_random_uuid(),'{}','{}','open',now()+interval '1 day',
             '["Demonstrativo publicado","Vínculo administrativo: avulsa"]',gen_random_uuid())`,
    /cobrança exige prova de origem/,
  );
  await blocked(
    `insert into stayo_charges(id,draft,snapshot,state,implementation_id,created_by)
     select gen_random_uuid(),'{}','{}','open',id,gen_random_uuid() from implementation_projects where code='TEST-19'`,
    /cobrança exige prova de origem/,
  );
  console.log(
    "OK · cenário com duas avulsas recusado, documento em outra ficha também sem prova de origem",
  );
  await blocked("update op_tasks set status='em_andamento'", /rotina/);
  await blocked("update op_tasks set cleaning_date_override=true", /rotina/);
  await blocked("update op_tasks set implementation_id=null", /rotina/);
  await blocked(
    "insert into op_task_team(task_id,staff_id) select t.id,s.id from op_tasks t cross join op_staff s limit 1",
    /rotina/,
  );
  await blocked(
    "insert into op_task_checklist(task_id,label) select id,'X' from op_tasks limit 1",
    /rotina/,
  );
  await blocked(
    "insert into op_expenses(task_id,description,amount) select id,'X',5 from op_tasks limit 1",
    /rotina/,
  );
  await blocked("update property_expenses set charged_to_owner=false", /despesas/);
  await blocked("update property_expenses set amount_cents=98", /revisão obsoleta/);
  await blocked(
    "insert into audit_logs(event,entity_type,request_id) select 'lab','lab',run_id::text from pilot_lab_guard",
    /duplicate key/,
  );
  console.log("OK · " + failures + " desvios recusados, inclusive falha tardia de auditoria");
  const before = await check();
  await observer.begin(async (tx) => {
    await tx`lock table pilot_lab.op_tasks in row exclusive mode`;
    await assert.rejects(sql.unsafe(rehearsal), { code: "55P03" });
  });
  await observer.begin(async (tx) => {
    await tx`select id from pilot_lab.payout_reservations limit 1 for update`;
    await assert.rejects(sql.unsafe(rehearsal), { code: "55P03" });
  });
  assert.deepEqual(await check(), before);
  const projects = (db) =>
    db`select id,code,core_property_id,status,operational_status from pilot_lab.implementation_projects order by code`;
  const oldProjects = await projects(observer);
  const expenses = () => sql`select * from property_expenses order by id`;
  const oldExpenses = await expenses();
  const rows = () =>
    sql`select r.id,r.central_reservation_id,t.id as task_id,t.due_date,r.gross_cents from payout_reservations r left join op_tasks t on t.payout_reservation_id=r.id order by r.id`;
  const oldRows = await rows();
  await assert.rejects(
    sql.begin(async (tx) => {
      await tx.unsafe(rehearsal);
      assert.deepEqual(await projects(observer), oldProjects);
      await assert.rejects(
        observer.begin(
          (other) => other`lock table pilot_lab.payout_reservations in row exclusive mode nowait`,
        ),
        { code: "55P03" },
      );
      throw new Error("rollback final");
    }),
    /rollback final/,
  );
  assert.deepEqual(await check(), before);
  console.log(
    "OK · escritor concorrente barrado, leitura sem estado intermediário e rollback integral",
  );

  await sql.begin((tx) => tx.unsafe(rehearsal));
  assert.deepEqual(await expenses(), oldExpenses);
  assert.equal(oldExpenses.length, 2);
  assert.deepEqual(await rows(), oldRows);
  assert.equal(oldRows.length, 7);
  assert.equal(oldRows.filter((r) => r.task_id).length, 5);
  assert.equal(oldRows.filter((r) => r.due_date?.getUTCMonth() === 11).length, 2);
  assert.equal(oldRows.filter((r) => r.due_date?.getUTCMonth() === 0).length, 3);
  const changedProjects = await projects(observer);
  for (const p of oldProjects) {
    const other =
      p.code === "IMP-00015" ? "IMP-00023" : p.code === "IMP-00023" ? "IMP-00015" : p.code;
    assert.deepEqual(
      { ...changedProjects.find((row) => row.id === p.id) },
      { ...p, core_property_id: oldProjects.find((row) => row.code === other).core_property_id },
    );
  }
  const counts = await sql`select p.code,count(*)::int as reservations,count(t.id)::int as cleanings
    from payout_reservations r join implementation_projects p on r.implementation_id=p.id
    join pilot_origin m on m.central_reservation_id=r.central_reservation_id and p.core_property_id=m.property_id
    left join op_tasks t on t.payout_reservation_id=r.id and t.implementation_id=p.id group by p.code order by p.code`;
  assert.deepEqual(
    Array.from(counts, (r) => ({ ...r })),
    [
      { code: "IMP-00015", reservations: 4, cleanings: 3 },
      { code: "IMP-00023", reservations: 3, cleanings: 2 },
    ],
  );
  const [audit] = await sql`select metadata from audit_logs where event='pilot_lab.reconciled'`;
  assert.equal(audit.metadata.finance_released, false);
  assert.equal(audit.metadata.expenses_for_review, 2);
  assert.notEqual(audit.metadata.before, audit.metadata.after);
  const after = await check();
  assert.equal(after.audit, 1);
  await assert.rejects(sql.unsafe(rehearsal), /inversão/);
  assert.deepEqual(await check(), after);
  console.log(
    "OK · 2 fichas, 7 reservas e 5 limpezas preservadas por ID, 2 despesas inalteradas, A106 e 07 intactos, auditoria única e repetição recusada",
  );
} finally {
  await Promise.all([
    sql.end({ timeout: 1 }),
    observer.end({ timeout: 1 }),
    setup.end({ timeout: 1 }),
  ]);
  if (started) run("pg_ctl", "-m", "immediate", "-w", "stop");
  rmSync(root, { recursive: true, force: true });
}
