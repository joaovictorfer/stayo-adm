// One C1-only installation, one protected job cycle and no owner-import DDL.
// PostgreSQL and both application transports are isolated by the existing test harness.
import assert from "node:assert/strict";
import { isolated } from "./c1.mjs";
import { job, ownerProbe, readSource } from "./c1-job-bridge.mjs";
import { seed, audit, persisted, verifyResults, assertRound } from "./c1-job.mjs";

async function catalog(db, ready) {
  const [result] = await db.unsafe(readSource(null, "docs/proposals/c1/release-check.sql"));
  assert.equal(result.catalog_ready, ready, JSON.stringify(result));
  assert.equal(result.import_1a_absent, true);
  if (ready) {
    assert.equal(result.guarded_tables, 32);
    assert.equal(result.restrictive_policies, 9);
  }
  return result;
}

async function ownerState(db) {
  return db`select
    (select jsonb_agg(p order by p.id) from implementation_projects p) as projects,
    (select jsonb_agg(o order by o.id) from owner_records o) as owners,
    (select jsonb_agg(i order by i.implementation_id,i.owner_id) from implementation_owners i) as parties,
    (select count(*) from owner_portal_accounts) as accounts,
    (select count(*) from owner_portal_invitations) as invitations`;
}

// Project the fields requested by the real handler under an authenticated admin.
// Keep all calls read-only. The service must reach the missing SQL signature on
// a valid, free candidate, including when a stale client submits confirmation.
async function missingImport(db) {
  const [fixture] = await db`insert into implementation_projects
    (id,code,status,operational_status,core_property_id)
    values(fixture_id('probe'), 'TEST-OWNER','prospect','nao_classificado',fixture_id('probe-project'))
    returning id,core_property_id,fixture_id('probe-owner') as owner,fixture_id('admin') as actor`;
  const before = await ownerState(db);
  const read = (fn) =>
    db.begin("read only", async (tx) => {
      await tx`set local role authenticated`;
      await tx`select set_config('request.jwt.claim.sub',${fixture.actor},true)`;
      const data = await fn(tx);
      return { data, count: data.length, error: null };
    });
  const supabase = {
    async rpc(name, params) {
      if (name === "has_admin_role") {
        assert.deepEqual([...params.roles], ["super_admin", "admin"]);
        const { data } = await read(
          (tx) => tx`select public.has_admin_role('super_admin','admin') as allowed`,
        );
        return { data: data[0].allowed, error: null };
      }
      assert.equal(name, "c1_review_scope");
      const { data } = await read((tx) => tx`select public.c1_review_scope() as scope`);
      return { data: data[0].scope, error: null };
    },
    from(table) {
      if (table === "implementation_projects")
        return {
          select: () => ({
            not: () =>
              read(
                (tx) => tx`select p.id, p.code, p.status, p.operational_status,
            p.owner_id,p.core_property_id,p.core_owner_id,p.updated_at::text,
            coalesce((select jsonb_agg(jsonb_build_object('owner_id',owner_id,'role',role))
                from implementation_owners where implementation_id=p.id),'[]'::jsonb) as implementation_owners
            from implementation_projects p where p.core_property_id is not null`,
              ),
          }),
        };
      assert.equal(table, "owner_records");
      return {
        select: () => ({
          eq: (key, id) => {
            assert.equal(key, "core_owner_id");
            assert.equal(id, fixture.owner);
            return read(
              (tx) =>
                tx`select id,core_owner_id,lifecycle_status from owner_records where core_owner_id=${id}`,
            );
          },
        }),
      };
    },
  };
  const attempts = [];
  const service = {
    async rpc(name, p) {
      assert.equal(name, "import_owner_v1");
      assert.equal(p.p_actor, fixture.actor);
      assert.equal(p.p_core, fixture.owner);
      assert.equal(p.p_project, fixture.id);
      assert.equal(p.p_preview, true);
      await assert.rejects(
        db.begin("read only", async (tx) => {
          await tx`set local role service_role`;
          await tx`select public.import_owner_v1(${p.p_actor}::uuid,${p.p_project}::uuid,${p.p_property}::uuid,
          ${p.p_updated_at}::timestamptz,${p.p_expected_owner}::uuid,${p.p_expected_core}::uuid,${p.p_local}::uuid,
          ${p.p_core}::uuid,${p.p_name}::text,${p.p_phone}::text,${p.p_email}::text,${p.p_preview}::boolean)`;
        }),
        { code: "42883" },
      );
      attempts.push(p.p_preview);
      return { data: null, error: { code: "PGRST202" } };
    },
  };
  const handle = ownerProbe(service, async (input, init) => {
    assert.equal(init.method, "GET");
    assert.equal(new URL(input).pathname, "/api/v1/admin/owners");
    const owner = {
      id: fixture.owner,
      is_active: true,
      full_name: "Sintético",
      properties: [
        {
          property_id: fixture.core_property_id,
          role: "titular",
          status: "ativo",
          start_date: "2020-01-01",
          end_date: null,
        },
      ],
    };
    return Response.json({
      data: { items: [owner], page: { count: 1, limit: 100, has_more: false, next_cursor: null } },
    });
  });
  for (const step of [{ mode: "preview" }, { mode: "confirm", revision: "0".repeat(64) }]) {
    await assert.rejects(
      handle({ supabase, userId: fixture.actor }, step),
      /Importação indisponível/,
    );
    assert.deepEqual(await ownerState(db), before);
  }
  assert.deepEqual(attempts, [true, true]);
}

await isolated(async (db) => {
  const stays = await seed(db);
  const original = await audit(db);
  const owners = await ownerState(db);
  await catalog(db, false);
  const installer = await db.reserve();
  try {
    await installer.unsafe(readSource(null, "docs/proposals/c1/containment.sql")).simple();
  } finally {
    installer.release();
  }
  await catalog(db, true);
  assert.equal((await db`select active from c1.control`)[0].active, false);
  console.log(
    "ok - C1 catalog ready while inactive, 32 guarded tables and no owner-import overload",
  );

  // Negative controls are rolled back in this disposable cluster before the cut.
  const rollback = new Error("end of isolated catalog probe");
  await assert.rejects(
    db.begin(async (tx) => {
      await tx`grant execute on function public.public_stayo_charge(text) to anon`;
      assert.deepEqual((await catalog(tx, false)).invalid_rpcs, [
        "public.public_stayo_charge(text)",
      ]);
      await tx`revoke execute on function public.public_stayo_charge(text) from anon`;
      await tx`alter table public.op_tasks disable trigger c1_before_write`;
      assert.equal((await catalog(tx, false)).guarded_tables, 31);
      await tx`alter table public.op_tasks enable trigger c1_before_write`;
      await tx`alter policy c1_storage_update on storage.objects to authenticated`;
      const mismatch = await catalog(tx, false);
      assert.equal(mismatch.guarded_tables, 32);
      assert.equal(mismatch.restrictive_policies, 8);
      await tx`alter policy c1_storage_update on storage.objects to anon,authenticated`;
      await catalog(tx, true);
      await tx`drop policy c1_receipt_read on storage.objects`;
      assert.equal((await catalog(tx, false)).restrictive_policies, 8);
      throw rollback;
    }),
    (err) => err === rollback,
  );
  await catalog(db, true);
  await db`select c1.set_active(true,'Ensaio C1 sem importação',c1.scope_version())`;
  const cycle = await job(db, null, stays)();
  assertRound(cycle, true);
  await verifyResults(db, cycle);
  assert.equal(cycle.committed.length, 57);
  await persisted(db, stays);
  assert.deepEqual(await audit(db), original);
  assert.deepEqual(await ownerState(db), owners);
  console.log(
    "ok - 21 eligible, 19 complete, 2 held, 57 committed, pilot 7/5/2 and owners preserved",
  );
  await missingImport(db);
  await catalog(db, true);
  assert.deepEqual(await audit(db), original);
  console.log(
    "ok - preview and confirm both reached missing RPC in preview, explicit refusal with no writes",
  );
});
