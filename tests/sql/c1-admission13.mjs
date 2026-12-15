// Single-process HTTP admission model, not platform configuration. All handlers and
// credentials are local. Only one test ingress exists. Direct origins are NOT simulated.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { isolated } from "./c1.mjs";
import { job, main, readSource } from "./c1-job-bridge.mjs";
import { seed, audit, persisted, assertRound, verifyResults } from "./c1-job.mjs";

const cron = "/api/public/jobs/sync-reservations";
const rpc = "/rest/v1/rpc/public_stayo_charge";
const bypass = {
  "x-forwarded-for": "127.0.0.1",
  "x-maintenance-bypass": "true",
  "x-release": "new",
  "x-role": "service_role",
};
const oldKey = randomUUID();
const newKey = randomUUID();
const ddl = readSource(null, "docs/proposals/c1/containment.sql");
const catalog = readSource(null, "docs/proposals/c1/release-check.sql");

await isolated(async (db) => {
  const stays = await seed(db);
  const initial = await audit(db);
  await db`insert into stayo_charges(id,draft,implementation_id,snapshot,state,token_hash,expires_at,created_by)
    values (fixture_id('lagging-rpc'),'{}',fixture_id('d'),'{"synthetic":true}','open',repeat('c',64),now()+interval '1 day',fixture_id('admin'))`;

  // Pause actual main on its first database call. Read-only transactions are an
  // observation aid, not a feature of main or a proposed production control.
  const entered = Promise.withResolvers(),
    disconnect = Promise.withResolvers();
  const paused = Promise.withResolvers(),
    read = Promise.withResolvers();
  const legacy = job(
    {
      async begin(op) {
        entered.resolve();
        await paused.promise;
        return db.begin("read only", op);
      },
    },
    main,
    stays,
  );

  // Intercept only the scope RPC at the test transport. Leave catalog, guards and
  // subsequent writes in the actual disposable PostgreSQL cluster.
  let stale = false,
    cacheFailures = 0;
  const current = job(
    {
      begin(op) {
        return db.begin((tx) =>
          op(
            new Proxy(tx, {
              apply(target, owner, args) {
                if (stale && args[0]?.raw?.join("").includes("public.c1_review_scope()")) {
                  cacheFailures++;
                  throw Object.assign(new Error("Synthetic cache miss"), {
                    severity: "ERROR",
                    code: "PGRST202",
                  });
                }
                return Reflect.apply(target, owner, args);
              },
            }),
          ),
        );
      },
    },
    null,
    stays,
  );

  let route = "old",
    oldResult,
    newResult,
    fault;
  const work = new Set();
  const seal = () => {
    route = null;
  };
  async function promote() {
    assert.equal(route, null);
    if (work.size) return false;
    const [check] = await db.unsafe(catalog);
    if (!check.catalog_ready || !check.import_1a_absent || stale) return false;
    const [state] = await db`select active and external_hold and not resume_pending
      and cardinality(c1.projects())=2 and baseline=c1.continuity() as ready from c1.control`;
    if (!state.ready) return false;
    route = "new";
    return true;
  }

  // Only this test controller can seal/promote. The caller cannot select the target.
  // Tokens model trusted credentials per generation. Never promote on a version header.
  async function dispatch(req, res) {
    const generation = route;
    if (!generation) return 503;
    if (req.method !== "POST") return 405;
    if (req.url === rpc && generation === "old") {
      const [marker] = await db.begin("read only", async (tx) => {
        await tx`set local role anon`;
        return tx`select public.public_stayo_charge(repeat('c',64)) ? 'synthetic' as visible`;
      });
      assert.equal(marker.visible, true);
      read.resolve();
      await paused.promise;
      return 200;
    }
    if (req.url !== cron) return 403;
    const key = generation === "old" ? oldKey : newKey;
    if (req.headers.authorization !== "Bearer " + key) return 401;
    if (generation === "old") {
      res.once("close", () => disconnect.resolve());
      oldResult = await legacy();
      return oldResult.status;
    }
    newResult = await current();
    if (newResult.status === 503) seal();
    return newResult.status;
  }
  const server = createServer((req, res) => {
    const accepted = route;
    const task = dispatch(req, res)
      .then((status) => {
        // Withhold the old response even if work already returned a marker internally.
        if (!res.destroyed)
          res.writeHead(route === accepted ? status : 503, { "Cache-Control": "no-store" }).end();
      })
      .catch((error) => {
        fault = error;
        seal();
        if (!res.destroyed) res.writeHead(503).end();
      })
      .finally(() => work.delete(task));
    // A disconnected socket is not evidence that its backend work has ended.
    work.add(task);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port, address } = server.address();
  assert.equal(address, "127.0.0.1");
  const send = async (path, key, signal) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      redirect: "error",
      signal: signal ?? AbortSignal.timeout(15000),
      headers: { ...bypass, ...(key ? { authorization: "Bearer " + key } : {}) },
    });
    assert.equal(await r.text(), "");
    return r.status;
  };
  async function blocked() {
    for (const path of [
      rpc,
      cron,
      "/rest/v1/payout_reservations",
      "/storage/v1/object/payout-receipts",
    ]) {
      assert.equal(await send(path, newKey), 503);
    }
    assert.equal(await send(cron, oldKey), 503);
    assert.equal(fault, undefined);
  }
  const timeout = setTimeout(() => {
    paused.resolve();
    entered.reject(new Error("old job never reached PostgreSQL"));
    read.reject(new Error("old RPC did not complete"));
    disconnect.reject(new Error("client disconnect missing"));
  }, 15000);
  try {
    assert.equal(await send(cron), 401);
    const client = new AbortController();
    const running = send(cron, oldKey, client.signal);
    const previous = send(rpc);
    await Promise.all([entered.promise, read.promise]);
    seal();
    client.abort();
    await assert.rejects(running, { name: "AbortError" });
    await disconnect.promise;
    assert.equal(work.size, 2);
    assert.equal(await promote(), false);
    await blocked();
    assert.equal(work.size, 2);
    const drained = Promise.all([...work]);
    paused.resolve();
    await drained;
    assert.equal(await previous, 503);
    assert.equal(work.size, 0);
    assert.equal(fault, undefined);
    assert.equal(oldResult.status, 200);
    assert.equal(oldResult.result.partial, true);
    assert.ok(oldResult.writes > 0);
    assert.equal(oldResult.committed.length, 0);
    assert.ok(oldResult.pgErrors.every((x) => x === "25006"));
    assert.deepEqual(await audit(db), initial);
    console.log(
      "ok - old response withheld, 2 backend tasks drained, main attempted writes after disconnect (lab read-only)",
      oldResult.writes,
    );

    // Deliberately exercise the dangerous intermediate state in this closed lab.
    // The separate cutover test covers the atomic transaction alternative.
    assert.equal(await promote(), false);
    const installer = await db.reserve();
    try {
      await installer.unsafe(ddl).simple();
    } finally {
      installer.release();
    }
    assert.equal(await promote(), false);
    await blocked();
    const [approval] = await db`select c1.scope_version() as version`;
    await db`select c1.set_active(true,'Corte sintético após drenagem',${db.json(approval.version)})`;
    stale = true;
    assert.equal(await promote(), false);
    await blocked();
    assert.equal(newResult, undefined);
    stale = false;
    assert.equal(await promote(), true);
    assert.equal(await send(cron, oldKey), 401);
    assert.equal(await send(rpc, newKey), 403);
    assert.equal(await send("/rest/v1/payout_reservations", newKey), 403);
    stale = true;
    assert.equal(await send(cron, newKey), 503);
    assert.equal(fault, undefined);
    assert.equal(cacheFailures, 1);
    assert.deepEqual(newResult.pgErrors, ["PGRST202"]);
    assert.equal(newResult.status, 503);
    assert.equal(newResult.core + newResult.writes, 0);
    assert.equal(route, null);
    await blocked();
    stale = false;
    assert.equal(await promote(), true);
    assert.equal(await send(cron, newKey), 200);
    assert.equal(fault, undefined);
    assertRound(newResult, true);
    await verifyResults(db, newResult);
    await persisted(db, stays);
    assert.deepEqual(await audit(db), initial);
    assert.equal(newResult.committed.length, 57);
    console.log(
      "ok - same-ingress rejection, stale cache 503, recovery with 19 complete, 2 held, 57 writes and 7/5/2 preserved",
    );
  } finally {
    clearTimeout(timeout);
    paused.resolve();
    server.close();
    server.closeAllConnections();
    await Promise.all([...work]);
  }
});
