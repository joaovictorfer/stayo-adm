// Isolated only. Compare the projection to the two account readers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fixture, isolated } from "./c1.mjs";
import { seedLegacyWorkspaces } from "./c1-privacy.mjs";
const read = (f) => readFileSync("docs/proposals/c1/" + f + ".sql", "utf8");
const query = read("preflight-scope13");
await isolated(async (db) => {
  await fixture(db);
  const results = () => db.begin("read only", (tx) => tx.unsafe(query).simple());
  const [[vis], [pop], stays, impact] = await results();
  assert.equal(vis.visible_all, true);
  const [restricted] = await db.begin("read only", async (tx) => {
    await tx.unsafe("set local role authenticated");
    return tx.unsafe(query.split("-- S1.")[0]);
  });
  assert.equal(restricted.visible_all, false);
  assert.deepEqual([pop.exact_inversion, pop.a106_unlinked, pop.imp07_outside], [true, true, true]);
  assert.deepEqual(
    [pop.linked, pop.eligible, pop.identified, pop.remaining_job],
    ["22", "21", "2", "19"],
  );
  assert.equal(new Set(stays.map((r) => r.reservation_key)).size, 7);
  assert.equal(stays.filter((r) => r.code === "IMP-00015").length, 3);
  assert.equal(stays.filter((r) => r.code === "IMP-00023").length, 4);
  assert.equal(
    stays.reduce((s, r) => s + Number(r.cleanings), 0),
    5,
  );
  assert.equal(impact[0].off_accounts, "0");
  assert.equal(impact[0].accounts_losing_all_off, "1");
  await seedLegacyWorkspaces(db);
  const [, , rows, projected] = await results();
  assert.equal(
    rows.reduce((s, r) => s + Number(r.cross_versions), 0),
    1,
  );
  assert.deepEqual(
    [
      "registered_accounts",
      "linked_accounts",
      "legacy_accounts",
      "off_accounts",
      "hold_accounts",
      "lost_pairs_off",
      "accounts_losing_all_hold",
      "extra_pairs_held",
      "last_untraceable",
      "publications_legacy",
      "publications_off",
      "publications_hold",
    ].map((k) => projected[0][k]),
    ["2", "2", "2", "2", "2", "5", "0", "1", "4", "7", "3", "2"],
  );
  const accounts = await db`select id from owner_portal_accounts`;
  async function compare(column, modern) {
    const actual = [];
    for (const a of accounts) {
      const rows = await db.begin("read only", async (tx) => {
        await tx`set local role authenticated`;
        await tx`select set_config('request.jwt.claim.sub',${a.id}::text,true)`;
        return tx.unsafe(
          "SELECT code FROM implementation_projects WHERE " +
            (modern ? "owner_workspace_for_account_v12" : "owner_workspace_for_account") +
            "(id) IS NOT NULL",
        );
      });
      actual.push(...rows.map((r) => r.code));
    }
    for (const r of projected.slice(1))
      assert.equal(
        actual.filter((code) => code === r.code).length,
        Number(r[column]),
        r.code + " " + column,
      );
    console.log(column, actual.length);
  }
  await compare("legacy_accounts", false);
  await db.begin(async (tx) => {
    await tx`update implementation_projects set core_owner_id=null where id=fixture_id('a')`;
    const [, , , f] = await tx.unsafe(query).simple();
    assert.equal(f[0].lost_pairs_identity_only, "1");
    assert.equal(f.find((r) => r.code === "IMP-00023").identity_state, "ausente");
    await tx`update implementation_projects set core_owner_id=fixture_id('mismatch') where id=fixture_id('a')`;
    const [, , , g] = await tx.unsafe(query).simple();
    assert.equal(g[0].lost_pairs_identity_only, "1");
    assert.equal(g.find((r) => r.code === "IMP-00023").identity_state, "divergente");
    await tx`update implementation_projects set core_owner_id=(select core_owner_id from owner_records where id=fixture_id('person')) where id=fixture_id('a')`;
  });
  const installer = await db.reserve();
  try {
    await installer.unsafe(read("containment")).simple();
  } finally {
    installer.release();
  }
  assert.equal(
    (await db`select count(*) as n from pg_proc where proname='import_owner_v1'`)[0].n,
    "0",
  );
  await compare("off_accounts", true);
  const [{ v }] = await db`select c1.scope_version() AS v`;
  await db`select c1.set_active(true,'Synthetic preflight',${db.json(v)})`;
  await compare("hold_accounts", true);
});
