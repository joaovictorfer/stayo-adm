// Laboratory only. No connection outside isolated(), no file or credentials for a hosted cut.
// Exercise a transaction boundary, not a production installer.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { isolated } from "./c1.mjs";
import { job, main, readSource } from "./c1-job-bridge.mjs";
import { seed, audit, persisted, assertRound, verifyResults } from "./c1-job.mjs";

function pinned(file, digest) {
  const text = readSource(null, "docs/proposals/c1/" + file + ".sql");
  assert.equal(createHash("sha256").update(text).digest("hex"), digest, file);
  return text;
}
const proposal = pinned(
  "containment",
  "bf03df4c04b6389c94bb99e311d4c8cd37b0d81ce95836214718d25d0a92e249",
);
const catalog = pinned(
  "release-check",
  "52ad9641cd9ab818fd2a7ae86ff8dd0247ffa2e73308ae18a0a0c6cbc23a8ada",
);
const preflight = pinned(
  "preflight-catalog13",
  "f0beee924dcf2920ad1bdc57a2bed9db314d6ed4a06f32e8ecf7ad47d2024f1f",
);
const block = (n) =>
  preflight
    .split("-- C13." + n + " ")[1]
    .split("\n")
    .slice(1)
    .join("\n")
    .split("-- C13.")[0];
assert.deepEqual(proposal.match(/^(?:BEGIN|COMMIT);$/gm), ["BEGIN;", "COMMIT;"]);
assert.ok(proposal.endsWith("COMMIT;\n"));
// postgres.js owns the transaction. Keep all other bytes, including lock_timeout.
const ddl = proposal.replace(/^BEGIN;$/m, "").replace(/^COMMIT;$/m, "");

// Before installation c1.scope_version() does not exist. Render its read-only
// projection from the pinned functions and the specified initial state. The
// actual SQL later compares the supplied JSONB to its own authoritative version.
function expression(name) {
  const text = proposal.split("CREATE FUNCTION c1." + name + "()")[1].split("$$")[1];
  assert.match(text, /^\s*(?:WITH|SELECT|VALUES)\s/i);
  return text.replaceAll("c1.targets()", "targets");
}
const reviewedScope = `
  WITH targets(id,code,reported,official) AS (${expression("targets")}),
  control AS (SELECT true AS singleton,false AS active,false AS resume_pending,
    false AS external_hold,0::bigint AS revision,NULL::text AS baseline),
  projects(ids) AS (${expression("projects").replace("c1.core_ids()", "(" + expression("core_ids") + ")::uuid[]")}),
  derived(value) AS (${expression("derived_version")}),
  scope(doc) AS (${expression("scope_version")
    .replaceAll("c1.control", "control")
    .replace("c1.derived_version()", "(select value from derived)")
    .replace("c1.projects()", "(select ids from projects)::uuid[]")})
  SELECT doc::text AS approval FROM scope`;
assert.doesNotMatch(reviewedScope, /c1\./);
async function approval(db) {
  const [row] = await db.begin("read only", (tx) => tx.unsafe(reviewedScope));
  assert.equal(Object.keys(JSON.parse(row.approval).projects).length, 2);
  return row.approval;
}

async function legacyCatalog(db) {
  const [state] = await db`select to_regnamespace('c1') is null as before`;
  assert.ok(state.before);
  const [result] = await db.unsafe(catalog);
  assert.equal(result.catalog_ready, false);
  assert.equal(result.import_1a_absent, true);
  return [await db.unsafe(block(2)), await db.unsafe(block(3))];
}
async function ready(tx, expected) {
  const [row] = await tx.unsafe(catalog);
  assert.ok(row.import_1a_absent);
  assert.equal(row.catalog_ready, expected, JSON.stringify(row));
  if (!expected) assert.deepEqual(row.invalid_rpcs, ["public.c1_review_scope()"]);
}

async function pending(db, number) {
  for (let round = 0; round < 100; round++) {
    const [counts] = await db.unsafe(block(4));
    if (Number(counts.lock_waits) >= number) {
      const [{ queued }] = await db`select count(distinct pid)::int as queued from pg_locks
        where not granted and relation in ('public.payout_reservations'::regclass,'public.implementation_projects'::regclass,'public.stayo_charges'::regclass)`;
      if (queued === number) return;
    }
    await wait(10);
  }
  assert.fail("Missing in-flight statements");
}

function oldWrite(db, service = false) {
  return db
    .begin(async (tx) => {
      if (service) await tx`set local role service_role`;
      else {
        await tx`set local role authenticated`;
        await tx`select set_config('request.jwt.claim.sub',fixture_id('admin')::text,true)`;
      }
      const rows = await tx`update payout_reservations set gross_cents=gross_cents
      where central_reservation_id=fixture_id(${service ? "central4" : "central5"}) returning id`;
      return rows.count;
    })
    .catch((e) => e.code);
}

// Ask for one boolean only. This tests whether a legacy RPC already executing
// still returns a synthetic marker across a concurrent change of body and ACL.
function oldReader(db) {
  return db
    .begin("read only", async (tx) => {
      await tx`set local role anon`;
      const [row] =
        await tx`select public.public_stayo_charge(repeat('c',64)) ? 'synthetic' as visible`;
      return row.visible;
    })
    .catch((e) => e.code);
}

await isolated(async (db) => {
  const stays = await seed(db);
  await db`insert into stayo_charges(id,draft,implementation_id,snapshot,state,token_hash,expires_at,created_by)
    values (fixture_id('probe-charge'),'{}',fixture_id('d'),'{"synthetic":true}','open',repeat('c',64),now()+interval '1 day',fixture_id('admin'))`;
  assert.equal(await oldReader(db), true);
  const oldJob = job(db, main, stays);
  const newJob = job(db, null, stays);
  const initial = await legacyCatalog(db);
  const targets = initial[1]
    .map((row) => {
      assert.ok(row.present && row.full_reader && row.reader_has_owner_rights);
      assert.match(row.ns, /^(public|storage)$/);
      assert.match(row.rel, /^[a-z_]+$/);
      return row.ns + "." + row.rel;
    })
    .sort();
  assert.equal(new Set(targets).size, 39);
  assert.equal(targets.length, 39);

  const attempt = (approved, probe) =>
    db.begin("isolation level read committed", async (tx) => {
      await tx.unsafe("LOCK TABLE " + targets.join(", ") + " IN ACCESS EXCLUSIVE MODE NOWAIT");
      const started = performance.now();
      await tx.unsafe(ddl).simple();
      const [inactive] = await tx`select active from c1.control`;
      assert.equal(inactive.active, false);
      const [outsider] = await db`select to_regnamespace('c1') is null as hidden`;
      assert.ok(outsider.hidden);
      if (probe) await probe(tx);
      const [check] = await tx.unsafe(catalog);
      if (!check.catalog_ready || !check.import_1a_absent) throw new Error("Catalog denied");
      await tx`select c1.set_active(true,'Ensaio sintético de transação única',${approved}::text::jsonb)`;
      const [state] = await tx`select active,external_hold,not resume_pending as operating_hold,
      baseline=c1.continuity() as intact,cardinality(c1.projects())::int as held,
      (select count(*)::int from c1.changes where event='activate' and scope_version=${approved}::text::jsonb) as events
      from c1.control`;
      assert.deepEqual(state, {
        active: true,
        external_hold: true,
        operating_hold: true,
        intact: true,
        held: 2,
        events: 1,
      });
      await ready(tx, true);
      return Math.round(performance.now() - started);
    });

  const obsolete = await approval(db);
  await db.begin(async (tx) => {
    const rows = await tx`update property_expenses set amount_cents=amount_cents
      where implementation_id=fixture_id('a') returning id`;
    assert.equal(rows.count, 1);
    const [traffic] = await db.unsafe(block(4));
    assert.ok(Number(traffic.possible_writers) >= 1);
    await assert.rejects(attempt(obsolete), { code: "55P03" });
  });
  await assert.rejects(attempt(obsolete), { code: "40001" });
  assert.deepEqual(await legacyCatalog(db), initial);
  console.log(
    "ok - active writer detected, NOWAIT refused, committed version change rejected, old catalog intact",
  );

  // An undrained caller resumes against the old schema if installation aborts.
  // Deliberately allow a no-op UPDATE in this isolated failure experiment only.
  let queued;
  const beforeFailure = await approval(db);
  await assert.rejects(
    attempt(beforeFailure, async (tx) => {
      queued = oldWrite(db);
      await pending(db, 1);
      await tx`alter function public.c1_review_scope() rename to pending_review_scope`;
      await ready(tx, false);
    }),
    /Catalog denied/,
  );
  assert.equal(await queued, 1);
  assert.deepEqual(await legacyCatalog(db), initial);
  const approved = await approval(db);
  assert.notEqual(approved, beforeFailure);
  console.log(
    "ok - unavailable RPC rolled back all DDL; escaped call resumed on old schema; approval invalidated",
  );

  const saved = await audit(db);
  let client, service, older, reader;
  const ms = await attempt(approved, async (tx) => {
    client = oldWrite(db);
    service = oldWrite(db, true);
    older = oldJob();
    reader = oldReader(db);
    await pending(tx, 4);
  });
  assert.deepEqual(await Promise.all([client, service]), ["42501", "42501"]);
  assert.equal(await reader, true);
  assert.equal(await oldReader(db), "42501");
  console.log(
    "ok - old RPC already started returned a synthetic marker after commit; fresh call denied",
  );
  const old = await older;
  assert.equal(old.status, 200);
  assert.equal(old.result.ok, false);
  assert.equal(old.result.partial, true);
  assert.equal(old.result.properties, 21);
  assert.equal(old.pgErrors.length, 5);
  assert.ok(old.pgErrors.every((code) => code === "42501"));
  assert.equal(old.committed.length, 57);
  const ids = await persisted(db, stays);
  assert.deepEqual(await audit(db), saved);
  console.log(
    "ok - 39 locked relations, 4 observed waits, no visible inactive state, two writes rejected; transaction body ms",
    ms,
  );
  console.log(
    "ok - main job HTTP 200 partial, 5 writes denied on held pair, 57 writes on free units",
  );

  // Catalog mismatch after the cut is different from an aborted installation.
  // Keep guards installed. Simulate an RPC temporarily absent, then restore it.
  await db`alter function public.c1_review_scope() rename to pending_review_scope`;
  await ready(db, false);
  const unavailable = await newJob();
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.result.status, "unavailable");
  assert.deepEqual(unavailable.pgErrors, ["42883"]);
  assert.equal(unavailable.core + unavailable.writes, 0);
  assert.equal(await oldWrite(db, true), "42501");
  await db`alter function public.pending_review_scope() rename to c1_review_scope`;
  await ready(db, true);
  const current = await newJob();
  assertRound(current, true);
  await verifyResults(db, current);
  assert.deepEqual(await persisted(db, stays), ids);
  assert.deepEqual(await audit(db), saved);
  assert.equal(current.committed.length, 57);
  const [final] =
    await db`select active and external_hold and baseline=c1.continuity() as protected,
    revision::int as revision from c1.control`;
  assert.deepEqual(final, { protected: true, revision: 1 });
  console.log(
    "ok - new job HTTP 503 without scope, zero Core or writes; recovery 19 free, 2 held, 7/5/2 intact",
  );
});
