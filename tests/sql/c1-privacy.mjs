import assert from "node:assert/strict";

// Only called by the isolated PostgreSQL runner before the C1 proposal is installed.
export async function seedLegacyWorkspaces(db) {
  await db.begin(async (tx) => {
    await tx`update implementation_projects set owner_id=fixture_id('person')
      where id in (select fixture_id('ok'||n) from generate_series(15,19) n)`;
    await tx`update owner_records set core_owner_id=fixture_id(id::text),lifecycle_status='ativo'
      where id in (fixture_id('person'),fixture_id('second'))`;
    await tx`update implementation_projects p set core_owner_id=o.core_owner_id
      from owner_records o where p.owner_id=o.id`;
    await tx`insert into auth.users values (fixture_id('second-account'))`;
    await tx`insert into owner_portal_accounts(id,owner_id)
      values(fixture_id('second-account'),fixture_id('second'))`;
    await tx`insert into payout_reservations(id,implementation_id,channel,guest_name,checkin_date,checkout_date,gross_cents)
      values(fixture_id('gone'),fixture_id('ok16'),'direta','Sintético','2020-01-02','2020-01-03',100)`;
    await tx`insert into implementation_timeline_updates(id,implementation_id,title,owner_visible) values
      (fixture_id('removed-event'),fixture_id('ok18'),'Teste',true),
      (fixture_id('safe-event'),fixture_id('ok19'),'PRIVATE-MARKER',true),
      (fixture_id('hidden-event'),fixture_id('ok19'),'Outro',false),
      (fixture_id('duplicate-event'),fixture_id('ok19'),'Mesmo identificador',true)`;
    await tx`insert into implementation_inspections(id,implementation_id,owner_visible)
      values(fixture_id('duplicate-event'),fixture_id('ok19'),true)`;

    // Expired and revoked capabilities have no permission, even on the otherwise valid free unit.
    await tx`insert into owner_workspace_links(implementation_id,owner_id,token_hash,snapshot,created_by,created_at,expires_at,revoked_at)
      select p.id,p.owner_id,repeat(k,64),jsonb_build_object('implementationId',p.id,'months','[]'::jsonb,
        'history','[]'::jsonb),fixture_id('admin'),now()-interval '1 day',
        case when k='1' then now()-interval '1 hour' else now()+interval '1 day' end,
        case when k='2' then now() end
      from implementation_projects p cross join unnest(array['1','2']) k where p.id=fixture_id('ok19')`;
    // Genuine earlier publication, followed by an unresolved latest version on ok16.
    await tx`insert into owner_workspace_links(implementation_id,owner_id,token_hash,snapshot,created_by,created_at)
      select id,owner_id,repeat('3',64),jsonb_build_object('implementationId',id,'months','[]'::jsonb,
        'history','[]'::jsonb),fixture_id('admin'),now()-interval '1 day'
      from implementation_projects where id=fixture_id('ok16')`;
    await tx`insert into owner_workspace_links(implementation_id,owner_id,token_hash,snapshot,created_by)
      select p.id,p.owner_id,repeat(test.hash,64),jsonb_build_object(
       'implementationId',p.id, 'propertyName','Teste', 'code',p.code, 'guestName','PRIVATE-MARKER',
       'months',jsonb_build_array(jsonb_build_object('competence','2026-12','guest_document','PRIVATE-MARKER',
         'reservations',case when test.res is null then '[]'::jsonb else
           jsonb_build_array(jsonb_build_object('id',fixture_id(test.res),'guestName','PRIVATE-MARKER')) end)),
       'history',case when test.ev is null then '[]'::jsonb else jsonb_build_array(
         jsonb_build_object('id',fixture_id(test.ev),'title','PRIVATE-MARKER','category','Atualização',
           'date','2026-12-01','status','registrado','extra','PRIVATE-MARKER')) end),
       fixture_id('admin')
      from (values('ok15','4','res3',null),('ok16','5','gone',null),('ok17','6',null,'history-a'),
        ('ok18','7',null,'removed-event'),('ok19','8',null,'safe-event')) test(key,hash,res,ev)
      join implementation_projects p on p.id=fixture_id(test.key)`;
    await tx`delete from payout_reservations where id=fixture_id('gone')`;
    await tx`delete from implementation_timeline_updates where id=fixture_id('removed-event')`;
    await tx`update owner_workspace_links set snapshot=jsonb_set(snapshot,'{months,0,reservations,0}',
       jsonb_build_object('id',fixture_id('res3'),'guestName','PRIVATE-MARKER','cpfMasked','PRIVATE-MARKER',
         'code','PRIVATE-MARKER','channel','PRIVATE-MARKER','extra','PRIVATE-MARKER','total',50000))
       where implementation_id=fixture_id('a')`;
  });
}

async function verifyRecipient(db) {
  const cases = [
    ["update owner_records set lifecycle_status='inativo' where id=fixture_id('person')", false],
    [
      "update implementation_projects set core_owner_id=fixture_id('wrong') where id=fixture_id('ok19')",
      false,
    ],
    [
      "update implementation_projects set operational_status='nao_classificado' where id=fixture_id('ok19')",
      false,
    ],
    [
      "update owner_portal_accounts set role='representante_legal' where id=fixture_id('owner')",
      false,
    ],
    ["update owner_portal_accounts set role='coproprietario' where id=fixture_id('owner')", false],
    [
      `update owner_portal_accounts set role='coproprietario' where id=fixture_id('owner');
        insert into implementation_owners values(fixture_id('ok19'),fixture_id('person'),'coproprietario')`,
      true,
    ],
    ["update owner_workspace_links set revoked_at=now() where token_hash=repeat('8',64)", false],
    [
      "update owner_workspace_links set expires_at=now()-interval '1 second' where token_hash=repeat('8',64)",
      false,
    ],
  ];
  const rollback = new Error("discard isolated access case");
  for (const [setup, allowed] of cases) {
    await assert.rejects(
      db.begin(async (tx) => {
        await tx.unsafe(setup).simple();
        await tx`set local role authenticated`;
        await tx`select set_config('request.jwt.claim.sub',fixture_id('owner')::text,true)`;
        const [result] =
          await tx`select owner_workspace_for_account_v12(fixture_id('ok19')) is not null as current,
        owner_workspace_for_account(fixture_id('ok19')) is not null as previous`;
        assert.deepEqual(result, { current: allowed, previous: allowed }, setup);
        throw rollback;
      }),
      (error) => error === rollback,
    );
  }
}

export async function privacy(db, as, active) {
  if (!active) await verifyRecipient(db);
  const account = (key) =>
    as(
      db,
      "owner",
      (tx) => tx`select owner_workspace_for_account_v12(fixture_id(${key})) as report,
        owner_workspace_for_account(fixture_id(${key})) as legacy`,
      "read only",
    );
  const linked = (hash) =>
    as(
      db,
      "anon",
      (tx) => tx`select owner_workspace_resolve_v12(repeat(${hash},64)) as report,
        owner_workspace_resolve(repeat(${hash},64)) as legacy`,
      "read only",
    );
  for (const [key, hash] of [
    ["ok15", "4"],
    ["ok16", "5"],
    ["ok17", "6"],
    ["ok18", "7"],
    ["ok19", "8"],
    ["a", "a"],
  ]) {
    const [{ report: fromLink, legacy: previousLink }] = await linked(hash);
    const [{ report: fromAccount, legacy: previousAccount }] = await account(key);
    assert.equal(previousLink, null, key);
    if (key === "ok19" || (key === "a" && !active)) {
      assert.deepEqual(fromLink, { authenticationRequired: true });
      assert.ok(fromAccount);
      assert.equal(JSON.stringify(fromAccount).includes("PRIVATE-MARKER"), false);
      assert.equal(JSON.stringify(previousAccount).includes("PRIVATE-MARKER"), false);
      if (key === "ok19") assert.equal(fromAccount.history[0].title, "Atualização");
      else {
        const row = fromAccount.months[0].reservations[0];
        assert.equal(row.total, 50000);
        assert.equal("guestName" in row || "cpfMasked" in row, false);
        assert.deepEqual(previousAccount.months[0].reservations[0], {
          ...row,
          guestName: "Reserva",
          cpfMasked: null,
        });
      }
    } else {
      assert.equal(fromLink, null, key);
      assert.equal(fromAccount, null, key);
      assert.equal(previousAccount, null, key);
    }
  }
  for (const hash of ["1", "2", "3"]) assert.equal((await linked(hash))[0].report, null);
  await assert.rejects(
    as(db, "anon", (tx) => tx`select owner_workspace_for_account_v12(fixture_id('ok19'))`),
    { code: "42501" },
  );
  const [other] = await as(
    db,
    "second-account",
    (tx) => tx`select
    owner_workspace_for_account_v12(fixture_id('ok19')) as other_account,
    owner_workspace_resolve_v12(repeat('8',64)) as link_only`,
  );
  assert.deepEqual(other, { other_account: null, link_only: { authenticationRequired: true } });
  // Ser parte de uma implantação não concede acesso aos valores de outro beneficiário.
  assert.equal((await account("ok1"))[0].report, null);
  await assert.rejects(
    as(
      db,
      "admin",
      (tx) =>
        tx`select admin_publish_owner_workspace(fixture_id('ok19'),repeat('9',64),'{}'::jsonb)`,
    ),
    { code: "42501" },
  );
  await assert.rejects(
    as(
      db,
      "service_role",
      (tx) => tx`update owner_workspace_links
      set snapshot=snapshot||'{"internalNotes":"PRIVATE-MARKER"}'::jsonb where token_hash=repeat('8',64)`,
    ),
    { code: "42501" },
  );
  const [unlinked] = await as(
    db,
    "no_profile",
    (tx) => tx`select owner_workspace_for_account_v12(fixture_id('ok19')) as report`,
    "read only",
  );
  assert.equal(unlinked.report, null);
  // Absent, duplicated and hidden references cannot be treated as public.
  const [data] = await db`select
    c1.snapshot_allowed(fixture_id('ok19'),jsonb_build_object('implementationId',fixture_id('ok19'),
     'months','[]'::jsonb,'history',jsonb_build_array(jsonb_build_object('id',fixture_id('hidden-event'))))) as hidden,
    c1.snapshot_allowed(fixture_id('ok19'),jsonb_build_object('implementationId',fixture_id('ok19'),
     'months',jsonb_build_array(jsonb_build_object('reservations','[{}]'::jsonb)))) as no_key,
    c1.snapshot_allowed(fixture_id('ok19'),jsonb_build_object('implementationId',fixture_id('ok19'),
     'months','[]'::jsonb,'history','[{"id":"invalid"}]'::jsonb)) as invalid,
    c1.snapshot_allowed(fixture_id('ok19'),jsonb_build_object('implementationId',fixture_id('ok19'),
     'months','[]'::jsonb,'history',jsonb_build_array(jsonb_build_object('id',fixture_id('duplicate-event'))))) as duplicate,
    c1.snapshot_allowed(fixture_id('a'),(select snapshot from owner_workspace_links
      where implementation_id=fixture_id('a')),true) as unsafe_publish,
    exists(select from owner_workspace_links where implementation_id=fixture_id('a')
      and snapshot::text like '%PRIVATE-MARKER%' and revoked_at is null) as originals`;
  assert.deepEqual(data, {
    hidden: false,
    no_key: false,
    invalid: false,
    duplicate: false,
    unsafe_publish: false,
    originals: true,
  });
  for (const profile of ["anon", "owner", "admin", "no_profile"]) {
    await assert.rejects(
      as(
        db,
        profile,
        (tx) => tx`select owner_workspace_guest_document(repeat('a',64),fixture_id('res3'))`,
      ),
      { code: "42501" },
    );
  }
  const [row] = await as(
    db,
    "owner",
    (tx) => tx`select count(*)::int as n from owner_workspace_links`,
    "read only",
  );
  assert.equal(row.n, 0);
}
