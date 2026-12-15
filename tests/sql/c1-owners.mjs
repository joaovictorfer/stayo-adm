import assert from "node:assert/strict";

// Todas as variações são sintéticas. Nenhum contato é obtido do Core.
const attempt = (actor = "admin", preview = false) => `
  select public.import_owner_v1(
    fixture_id('${actor}'), p.id,p.core_property_id,p.updated_at,p.owner_id,p.core_owner_id,
    (select id from owner_records where core_owner_id=fixture_id('candidate')),
    fixture_id('candidate'),'Sintético',null,null,${preview}) as result
  from implementation_projects p where p.id=fixture_id('trial')`;
const service = async (tx, sql) => {
  await tx`set local role service_role`;
  const [row] = await tx.unsafe(sql);
  await tx`reset role`;
  return row.result;
};
const fingerprint = (tx) => tx`select
  (select md5(jsonb_agg(o order by o.id)::text) from owner_records o) people,
  (select md5(jsonb_agg(p order by p.id)::text) from implementation_projects p) projects`;
const reset = new Error("rollback sintético");
const seed = async (tx) => {
  await tx`insert into implementation_projects(id,code,status,operational_status,core_property_id)
    values(fixture_id('trial'),'C1-PROSPECT','prospect','nao_classificado',fixture_id('trial-core'))`;
};
const local = `insert into owner_records(id,name,core_owner_id)
  values(fixture_id('candidate-local'),'Titular local',fixture_id('candidate'));`;
const assign = `update implementation_projects set owner_id=fixture_id('candidate-local') where id=fixture_id('trial');`;
const cases = [
  [
    "sem prova",
    `insert into owner_records(id,name) values(fixture_id('candidate-local'),'Sintético');` +
      assign,
  ],
  [
    "divergente",
    local +
      `update implementation_projects set owner_id=fixture_id('second') where id=fixture_id('trial')`,
  ],
  [
    "compartilhado",
    local +
      assign +
      `update implementation_projects set owner_id=fixture_id('candidate-local') where id=fixture_id('ok2')`,
  ],
  [
    "outra ficha por participante",
    local +
      `insert into implementation_owners values(fixture_id('ok2'),fixture_id('candidate-local'),'proprietario')`,
  ],
  [
    "coproprietário",
    local +
      `insert into implementation_owners values(fixture_id('trial'),fixture_id('candidate-local'),'coproprietario')`,
  ],
  [
    "representante",
    local +
      `insert into implementation_owners values(fixture_id('trial'),fixture_id('candidate-local'),'representante')`,
  ],
  [
    "titular arquivado",
    local +
      `update owner_records set lifecycle_status='inativo' where id=fixture_id('candidate-local')`,
  ],
  ["operação", `update implementation_projects set status='ativo' where id=fixture_id('trial')`],
  [
    "conta",
    local +
      `insert into owner_portal_accounts(id,owner_id) values(fixture_id('no_profile'),fixture_id('candidate-local'))`,
  ],
  [
    "convite",
    `insert into owner_portal_invitations(implementation_id,expires_at,token_hash)
     values(fixture_id('trial'),now()+interval '1 day',repeat('c',64))`,
  ],
  [
    "publicação",
    `insert into portal_visibility_releases(implementation_id) values(fixture_id('trial'))`,
  ],
  [
    "controle de versão",
    "select 1",
    attempt().replace("p.updated_at", "p.updated_at - interval '1 second'"),
  ],
];
export async function testOwners(db, { as, flip }) {
  for (const profile of [
    "admin",
    "super_admin",
    "operations",
    "finance",
    "commercial",
    "viewer",
    "no_profile",
    "anon",
  ]) {
    await assert.rejects(
      as(db, profile, (tx) => tx.unsafe(attempt())),
      { code: "42501" },
    );
  }
  for (const actor of ["operations", "finance", "commercial", "viewer", "inactive", "no_profile"]) {
    await assert.rejects(
      db.begin(async (tx) => {
        await seed(tx);
        await service(tx, attempt(actor));
      }),
      { code: "42501" },
    );
  }
  for (const active of [false, true]) {
    await assert.rejects(
      db.begin(async (tx) => {
        if (active) await flip(tx, true);
        await seed(tx);
        for (const [label, sql, call] of cases) {
          await tx`savepoint variation`;
          await tx.unsafe(sql).simple();
          const before = await fingerprint(tx);
          assert.equal(await service(tx, call || attempt()), "review", label);
          assert.deepEqual(await fingerprint(tx), before, label);
          await tx`rollback to variation`;
        }
        const before = await fingerprint(tx);
        assert.equal(await service(tx, attempt("super_admin", true)), "created");
        assert.deepEqual(await fingerprint(tx), before);
        await tx`savepoint failure`;
        await tx
          .unsafe(
            `create function pg_temp.skip_project() returns trigger language plpgsql as $$
          begin return null; end $$;
        create trigger zz_test before update on implementation_projects for each row execute function pg_temp.skip_project()`,
          )
          .simple();
        await assert.rejects(service(tx, attempt()), { code: "40001" });
        await tx`rollback to failure`;
        assert.deepEqual(await fingerprint(tx), before);
        assert.equal(await service(tx, attempt()), "created");
        const linked = await fingerprint(tx);
        assert.equal(await service(tx, attempt()), "unchanged");
        assert.deepEqual(await fingerprint(tx), linked);
        throw reset;
      }),
      (e) => e === reset,
    );
  }
  console.log(
    "ok owners - service-only, actor, preview, 12 reviews, rollback and replay in both states",
  );
}
