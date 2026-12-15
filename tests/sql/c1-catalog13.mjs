// Synthetic pre-installation inventory. No C1 or owner import proposal is installed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fixture, isolated } from "./c1.mjs";

const sql = readFileSync(
  new URL("../../docs/proposals/c1/preflight-catalog13.sql", import.meta.url),
  "utf8",
);
const blocks = sql.split(/^-- C13\.\d .*$/m).slice(1);
assert.equal(blocks.length, 6);
const run = (db, n) => db.begin("read only", (tx) => tx.unsafe(blocks[n - 1]));
const read = async (db, n) => (await run(db, n))[0];

await isolated(async (db) => {
  await fixture(db);
  const state = await read(db, 1);
  assert.equal(state.read_only, "on");
  assert.equal(state.c1_exists, false);
  assert.equal(state.full_stats, true);
  assert.equal(state.has_cron, false);
  assert.equal(state.has_pg_net_queue, false);
  assert.deepEqual(state.rpc_collisions, []);
  assert.equal(state.auth_uid, true);
  const functions = await run(db, 2);
  assert.equal(functions.length, 8);
  assert.ok(
    functions.every(
      (x) =>
        x.present &&
        x.body_matches &&
        x.prosecdef &&
        x.legacy_path &&
        x.overloads_including_target === "1",
    ),
  );
  const historical = readFileSync(
    new URL("../../docs/proposals/c1/evidencias.md", import.meta.url),
    "utf8",
  );
  assert.equal(functions.filter((x) => historical.includes(x.historical_definition_md5)).length, 6);
  const tables = await run(db, 3);
  assert.equal(tables.length, 39);
  assert.ok(tables.every((x) => x.present && x.full_reader && x.columns_sha));
  const guards = tables.filter((x) => x.kind === "guard").map((x) => x.rel);
  const proposal = readFileSync(
    new URL("../../docs/proposals/c1/containment.sql", import.meta.url),
    "utf8",
  );
  const list = proposal.match(/FOREACH tbl IN ARRAY ARRAY\[([\s\S]+?)\] LOOP/)[1];
  assert.equal(guards.length, 32);
  assert.deepEqual(guards, [...list.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).sort());
  const reservations = tables.find((x) => x.rel === "payout_reservations");
  assert.ok(
    reservations.triggers &&
      reservations.policies &&
      reservations.indexes &&
      reservations.constraints_both_ways,
  );
  const unprivileged = await db.begin("read only", async (tx) => {
    await tx`set local role anon`;
    return tx.unsafe(blocks[2]);
  });
  assert.ok(unprivileged.some((x) => !x.full_reader));
  assert.equal((await read(db, 4)).possible_writers, "0");
  const writer = await db.reserve();
  try {
    await writer`begin`;
    await writer`lock table public.payout_reservations in row exclusive mode`;
    const status = await read(db, 4);
    assert.equal(status.possible_writers, "1");
    assert.equal(status.transactions, "1");
  } finally {
    await writer`rollback`;
    writer.release();
  }
  assert.equal((await read(db, 4)).possible_writers, "0");

  // Synthetic pg_cron and pg_net table shapes only. No extensions or recipients.
  await db
    .unsafe(
      `
    create schema cron;
    create table cron.job(jobid bigint,jobname text,active boolean,schedule text,command text);
    create table cron.job_run_details(jobid bigint,start_time timestamptz,end_time timestamptz,status text);
    create schema net;
    create table net.http_request_queue(url text);
  `,
    )
    .simple();
  assert.equal((await read(db, 5)).candidates, "0");
  await db
    .unsafe(
      `
    insert into cron.job values
      (1,'sync-upcoming-reservations',true,'*/15 * * * *','/api/public/jobs/sync-reservations sentinel'),
      (2,'other',true,'* * * * *','sentinel');
    insert into cron.job_run_details values
      (1,now()-interval '1 minute',now(),'succeeded'),(1,now(),null,'running'),
      (1,now()-interval '9 days',now(),'failed'),(2,now(),now(),'failed');
    insert into net.http_request_queue values ('/api/public/jobs/sync-reservations?sentinel'),('other');
  `,
    )
    .simple();
  const jobs = await run(db, 5);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].path_mentioned, true);
  assert.equal(jobs[0].runs_7d, "2");
  assert.equal(jobs[0].sql_ok_7d, "1");
  assert.equal(jobs[0].unfinished_7d, "1");
  const queue = await read(db, 6);
  assert.equal(queue.queued_sync_candidates, "1");
  assert.ok(!JSON.stringify([jobs, queue]).includes("sentinel"));

  // Detect a definition drift, collision and missing routine without invoking any of them.
  await db
    .unsafe(
      `
    create or replace function public.public_stayo_charge(p_hash text) returns jsonb
      language sql as $$ select null::jsonb $$;
    create function public.c1_review_scope() returns jsonb language sql as $$ select null::jsonb $$;
    drop function public.owner_workspace_guest_document(text,uuid);
  `,
    )
    .simple();
  assert.equal((await read(db, 1)).rpc_collisions.length, 1);
  const drift = await run(db, 2);
  assert.equal(drift.filter((x) => x.body_matches === false).length, 1);
  assert.equal(drift.filter((x) => !x.present).length, 1);
  console.log(
    "ok - six read-only blocks, 8 routines, 32 guards + 7 dependencies, RLS, locks, schedule, queue and drift",
  );
});
