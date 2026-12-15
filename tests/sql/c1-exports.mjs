import assert from "node:assert/strict";

// Called only inside the temporary c1.mjs cluster. No real document or signing service.
export async function checkExports(db, as, held) {
  const [item] = await db`select fixture_id('a') a, fixture_id('d') d, fixture_id('ok1') free,
    fixture_id('res3') stay, (select id from property_expenses limit 1) expense,
    (select id from payout_payment_requests limit 1) request`;
  const section = {
    project: item.free,
    code: "TEST-1",
    reservations: [],
    expenses: [],
    transfers: [],
    receipts: [],
  };
  const allowed = async (profile, sections) =>
    (
      await as(
        db,
        profile,
        (tx) => tx`select public.c1_payout_export_allowed(${tx.json(sections)}) as allowed`,
        "read only",
      )
    )[0].allowed;
  const context = (project) =>
    as(
      db,
      "finance",
      (tx) => tx`select public.admin_payout_context(${project},'2026-11') is not null as ok`,
      "read only",
    );
  for (const profile of ["super_admin", "admin", "finance"]) {
    assert.equal(await allowed(profile, [section]), true);
    for (const [project, code] of [
      [item.a, "IMP-00023"],
      [item.d, "IMP-00015"],
    ]) {
      const target = { ...section, project, code };
      assert.equal(await allowed(profile, [target]), !held);
      assert.equal(await allowed(profile, [section, target]), !held);
    }
  }
  for (const profile of ["operations", "commercial", "viewer", "owner", "inactive", "no_profile"]) {
    assert.equal(await allowed(profile, [section]), false);
  }
  await assert.rejects(allowed("anon", [section]), { code: "42501" });
  assert.equal((await context(item.free))[0].ok, true);
  if (held) await assert.rejects(context(item.a), { code: "42501", message: /Vínculo em revisão/ });
  else assert.equal((await context(item.a))[0].ok, true);
  for (const patch of [
    { code: "IMP-00023" },
    { expenses: [item.expense] },
    { reservations: [item.stay] },
    { receipts: [item.request] },
    { transfers: [item.stay] },
  ]) {
    assert.equal(await allowed("finance", [{ ...section, ...patch }]), false);
  }
  const [count] = await as(
    db,
    "finance",
    (tx) => tx`select count(*)::int as n from storage.objects where bucket_id='payout-receipts'`,
    "read only",
  );
  assert.equal(count.n, held ? 0 : 1);
  const undo = new Error("rollback synthetic receipt");
  await assert.rejects(
    db.begin(async (tx) => {
      await tx`insert into storage.objects(bucket_id,name) select 'op-task-photos','expenses/'||fixture_id(k)::text||'/test.jpg' from (values('a'),('d'),('ok1')) keys(k)`;
      await tx`insert into payout_transfers(id,implementation_id,competence,paid_on,amount_cents)
        values(fixture_id('transfer-free'),fixture_id('ok1'),'2026-11',current_date,500)`;
      const [paid] =
        await tx`insert into payout_payment_requests(id,implementation_id,competence,amount_cents,snapshot,fingerprint,created_by,transfer_id,receipt_path)
        select fixture_id('request-free'),fixture_id('ok1'),'2026-11',500,'{}','synthetic',fixture_id('finance'),fixture_id('transfer-free'),
          fixture_id('ok1')::text||'/'||fixture_id('request-free')::text||'/receipt'
        returning id,transfer_id,receipt_path`;
      await tx`insert into storage.objects(bucket_id,name) values ('payout-receipts',${paid.receipt_path})`;
      await tx`set local role authenticated`;
      await tx`select set_config('request.jwt.claim.sub',fixture_id('finance')::text,true)`;
      const [seen] =
        await tx`select count(*)::int as n from storage.objects where bucket_id='op-task-photos' and name like 'expenses/%/test.jpg'`;
      assert.equal(seen.n, held ? 1 : 3);
      const [proof] = await tx`select
        exists(select from storage.objects where bucket_id='payout-receipts' and name=${paid.receipt_path}) as readable,
        public.c1_payout_export_allowed(${tx.json([{ ...section, receipts: [paid.id], transfers: [paid.transfer_id] }])}) as allowed`;
      assert.deepEqual(proof, { readable: true, allowed: true });
      throw undo;
    }),
    (error) => error === undo,
  );
}
