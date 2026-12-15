import assert from "node:assert/strict";

// Only called by the isolated PostgreSQL runner before the C1 proposal is installed.
export async function seedLegacyWorkspaces(db) {
  await db.begin(async (tx) => {
    await tx`update implementation_projects set owner_id=fixture_id('person')
      where id in (select fixture_id('ok'||n) from generate_series(15,19) n)`;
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

export async function privacy(db, as, active) {
  const account = (key) =>
    as(
      db,
      "owner",
      (tx) => tx`select owner_workspace_for_account(fixture_id(${key})) as report`,
      "read only",
    );
  const linked = (hash) =>
    as(
      db,
      "anon",
      (tx) => tx`select owner_workspace_resolve(repeat(${hash},64)) as report`,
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
    const [{ report: fromLink }] = await linked(hash);
    const [{ report: fromAccount }] = await account(key);
    assert.deepEqual(fromLink, fromAccount, key);
    if (key === "ok19" || (key === "a" && !active)) {
      assert.ok(fromLink);
      assert.equal(JSON.stringify(fromLink).includes("PRIVATE-MARKER"), false);
      if (key === "ok19") assert.equal(fromLink.history[0].title, "Atualização");
      else assert.equal(fromLink.months[0].reservations[0].total, 50000);
    } else assert.equal(fromLink, null, key);
  }
  for (const hash of ["1", "2"]) assert.equal((await linked(hash))[0].report, null);
  const [unlinked] = await as(
    db,
    "no_profile",
    (tx) => tx`select owner_workspace_for_account(fixture_id('ok19')) as report`,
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
