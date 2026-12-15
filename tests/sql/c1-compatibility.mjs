// Compare the actual main and candidate handlers with both SQL contracts.
// No HTTP, session, external storage or hosted project. Run from the repository root.
import assert from "node:assert/strict";
import { createHash, randomBytes, webcrypto } from "node:crypto";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { z } from "zod";
import { fixture, isolated } from "./c1.mjs";
import { main, readSource } from "./c1-job-bridge.mjs";

const read = (path) => readSource(null, path);
const legacyMarker = "SYNTHETIC-LEGACY";
const hash = (token) => createHash("sha256").update(token).digest("hex");

function sqlClient(db, role) {
  const query = (operation) =>
    db.begin("read only", async (tx) => {
      await tx`set local role ${tx(role)}`;
      if (role === "authenticated")
        await tx`select set_config('request.jwt.claim.sub',fixture_id('owner')::text,true)`;
      return operation(tx);
    });
  return {
    from(table) {
      assert.equal(table, "owner_portal_accounts");
      return {
        select(columns) {
          assert.equal(columns, "role");
          return {
            eq(column, id) {
              assert.equal(column, "id");
              return {
                async maybeSingle() {
                  const [data] = await query(
                    (tx) => tx`select role from owner_portal_accounts where id=${id}`,
                  );
                  return { data, error: null };
                },
              };
            },
          };
        },
      };
    },
    async rpc(name, params = {}) {
      if (name === "implementation_effective_cover") return { data: null, error: null };
      const signatures = {
        owner_workspace_resolve: ["p_hash", "text"],
        owner_workspace_resolve_v12: ["p_hash", "text"],
        owner_workspace_for_account: ["p_implementation_id", "uuid"],
        owner_workspace_for_account_v12: ["p_implementation_id", "uuid"],
        c1_external_scope: [],
        c1_review_scope: [],
        c1_financial_scope: [],
      };
      assert.ok(Object.hasOwn(signatures, name), name);
      const [key, cast] = signatures[name];
      assert.deepEqual(Object.keys(params), key ? [key] : []);
      try {
        const [row] = await query((tx) =>
          tx.unsafe(
            `select public.${name}(${key ? "$1::" + cast : ""}) as report`,
            key ? [params[key]] : [],
          ),
        );
        return { data: row.report, error: null };
      } catch (error) {
        if (error.code !== "42883") throw error;
        return { data: null, error: { code: "PGRST202" } };
      }
    },
  };
}

// TanStack routing and JWT transport are replaced, not the two parsers, the
// read handlers, the scope checks, or the account and link RPCs. Database
// identity and authorization are exercised with transaction-local roles.
function server(db, ref) {
  const service = sqlClient(db, "service_role");
  const account = sqlClient(db, "authenticated");
  const createServerFn = () => {
    let validator;
    const route = {
      middleware: () => route,
      inputValidator(v) {
        validator = v;
        return route;
      },
      handler: (fn) => async (args) => fn({ ...args, data: validator.parse(args.data) }),
    };
    return route;
  };
  const modules = new Map([
    ["zod", { z }],
    ["@tanstack/react-start", { createServerFn }],
    ["@tanstack/react-start/server", { setResponseHeader() {} }],
    ["@/integrations/supabase/auth-middleware", { requireSupabaseAuth: {} }],
    ["@/integrations/supabase/client.server", { supabaseAdmin: service }],
    ["@supabase/supabase-js", { createClient: () => sqlClient(db, "anon") }],
    ["./pdf/payout-pdf", {}],
    ["./payout-identity", {}],
  ]);
  const load = (name) => {
    if (modules.has(name)) return modules.get(name);
    assert.ok(
      ["./owner-workspace.functions", "./owner-workspace", "./c1-review"].includes(name),
      name,
    );
    const filename = "src/lib/" + name.slice(2) + ".ts";
    const code = ts.transpileModule(readSource(ref, filename), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const out = {};
    runInNewContext(
      code,
      {
        exports: out,
        require: load,
        crypto: webcrypto,
        TextEncoder,
        process: {
          env: { SUPABASE_URL: "https://isolated.invalid", SUPABASE_PUBLISHABLE_KEY: "fixture" },
        },
      },
      { filename },
    );
    modules.set(name, out);
    return out;
  };
  const handlers = load("./owner-workspace.functions");
  return {
    account: ({ implementationId, userId }) =>
      handlers.readAccountOwnerWorkspace({
        data: { implementationId },
        context: { userId, supabase: account },
      }),
    link: ({ token }, modern = !ref) =>
      handlers.readOwnerWorkspace({ data: modern ? { token, linkVersion: 12 } : { token } }),
    scope: () => load("./c1-review").readReviewScope(service),
    finance: () => load("./c1-review").readFinancialScope(service),
  };
}

async function seed(db) {
  await db`update owner_records set lifecycle_status='ativo',core_owner_id=fixture_id('primary-owner') where id=fixture_id('person')`;
  await db`update implementation_projects set owner_id=fixture_id('person'),core_owner_id=fixture_id('primary-owner')
    where id in (fixture_id('ok12'),fixture_id('ok13'),fixture_id('a'))`;
  const cases = [];
  for (const [key, hasRow] of [
    ["ok12", true],
    ["ok13", false],
    ["a", true],
  ]) {
    const token = randomBytes(32).toString("hex");
    const [ids] =
      await db`select fixture_id(${key}) as "implementationId",fixture_id('owner') as "userId",
      fixture_id('compat-'||${key}) as id`;
    const { implementationId, id } = ids;
    if (hasRow)
      await db`insert into payout_reservations(id,implementation_id,central_reservation_id,channel,guest_name,checkin_date,checkout_date,gross_cents)
      values(${id},${implementationId},fixture_id('central-compat-'||${key}),'direta','Simulado','2020-02-01','2020-02-02',50000)`;
    const row = {
      id,
      guestName: legacyMarker,
      cpfMasked: legacyMarker,
      code: "RSV-55",
      channel: "direta",
      checkin: "2020-02-01",
      checkout: "2020-02-02",
      total: 50000,
      stayo: 10000,
      owner: 40000,
      directReceipt: null,
      directConfirmed: false,
    };
    const total = hasRow ? 50000 : 0;
    const snapshot = {
      implementationId,
      code: "IMP-00012",
      propertyName: "Sintético",
      situation: "operacao",
      publishedAt: "2026-11-30T10:00:00Z",
      fee: 20,
      history: [],
      months: [
        {
          competence: "2020-02",
          reservations: hasRow ? [row] : [],
          total,
          ownerTotal: total * 0.8,
          airbnbReceived: null,
          expenses: 0,
          transferred: 0,
          closingAmount: null,
          balance: total * 0.8,
        },
      ],
    };
    await db`insert into owner_workspace_links(implementation_id,owner_id,token_hash,snapshot,created_by)
      values(${implementationId},fixture_id('person'),${hash(token)},${db.json(snapshot)},fixture_id('admin'))`;
    cases.push({ ...ids, token, total, hasRow });
  }
  return cases;
}

async function readReports(handlers, cases, pair) {
  for (const item of cases) {
    const response = await handlers.account(item);
    assert.ok(response, pair);
    const month = response.months[0];
    assert.equal(month.total, item.total);
    assert.equal(month.reservations.length, Number(item.hasRow));
    const link = await handlers.link(item);
    if (pair === "A") {
      // This is the reason the initial combination must be isolated from traffic.
      assert.equal(link.months[0].total, item.total);
      if (item.hasRow) assert.equal(month.reservations[0].guestName, legacyMarker);
    } else {
      assert.ok(!JSON.stringify(response).includes(legacyMarker));
      if (pair === "D") {
        assert.equal(JSON.stringify(link), '{"authenticationRequired":true}');
        if (item.hasRow) {
          assert.equal("guestName" in month.reservations[0], false);
          assert.equal("cpfMasked" in month.reservations[0], false);
        }
      } else {
        assert.equal(link, null);
        if (item.hasRow) {
          assert.equal(month.reservations[0].guestName, "Reserva");
          assert.equal(month.reservations[0].cpfMasked, null);
        }
      }
    }
  }
}

async function verifyCatalog(db, flag) {
  const [result] = await db.unsafe(read("docs/proposals/c1/release-check.sql"));
  assert.equal(result.catalog_ready, flag, JSON.stringify(result));
}

// An earlier job read is not permission to detach a newly linked task or cascade
// its preparation. Exercise the final privileged write, not just a UI guard.
async function lateDependencies(db, published) {
  const remove = (id) =>
    db.begin(async (tx) => {
      await tx`set local role service_role`;
      return tx`delete from payout_reservations where id=${id} returning id`;
    });
  await assert.rejects(remove(published), { code: "PT409" });
  const rows =
    await db`insert into payout_reservations(id,implementation_id,central_reservation_id,channel,guest_name,checkin_date,checkout_date)
    select fixture_id(label),fixture_id('ok14'),fixture_id('key-'||label),'direta','Simulado','2020-03-02','2020-03-04'
    from unnest(array['guard-task','guard-prep','guard-amount','guard-free']) label returning id`;
  assert.equal(rows.length, 4);
  await db`insert into op_tasks(implementation_id,payout_reservation_id,title,due_date)
    values(fixture_id('ok14'),fixture_id('guard-task'),'Simulado','2020-03-04')`;
  await db`insert into op_reservation_preparation(reservation_id,item,checked)
    values(fixture_id('guard-prep'),'kit',true)`;
  await db`update payout_reservations set manual_amounts=array['gross'] where id=fixture_id('guard-amount')`;
  const [{ free }] = await db`select fixture_id('guard-free') as free`;
  for (const { id } of rows) {
    if (id === free) assert.equal((await remove(id)).count, 1);
    else await assert.rejects(remove(id), { code: "PT409" });
  }
  const [kept] = await db`select
    (select count(*)::int from payout_reservations where implementation_id=fixture_id('ok14')) as rows,
    exists(select from op_tasks where payout_reservation_id=fixture_id('guard-task')) as task,
    exists(select from op_reservation_preparation where reservation_id=fixture_id('guard-prep')) as preparation`;
  assert.deepEqual(kept, { rows: 3, task: true, preparation: true });
  console.log(
    "ok - historical snapshot, task, preparation and manual amounts retained, unreferenced row removable",
  );
}

await isolated(async (db) => {
  await fixture(db);
  const cases = await seed(db);
  const before =
    await db`select id,md5(snapshot::text) as digest,revoked_at from owner_workspace_links order by id`;
  const old = server(db, main);
  const next = server(db, null);
  await verifyCatalog(db, false);
  await readReports(old, cases, "A");
  console.log(
    "A - previous SQL and previous handler reproduce unsafe historical link, traffic blocked",
  );
  for (const item of cases) {
    await assert.rejects(next.link(item), /Não foi possível conferir o acesso/);
    await assert.rejects(next.account(item), /Não foi possível consultar/);
  }
  await assert.rejects(next.scope(), /Não foi possível verificar/);
  await assert.rejects(next.finance(), /Não foi possível verificar/);
  console.log("C - new handlers deny missing RPCs, no legacy fallback");
  const installer = await db.reserve();
  try {
    await installer.unsafe(read("docs/proposals/owner-import-v1.sql")).simple();
    await verifyCatalog(db, false);
    await installer.unsafe(read("docs/proposals/c1/containment.sql")).simple();
  } finally {
    installer.release();
  }
  await verifyCatalog(db, true);
  await lateDependencies(db, cases[0].id);
  await readReports(old, cases, "B");
  console.log("B - previous parsers accept nonpersonal sentinels for linked account; links closed");
  await readReports(next, cases, "D");
  for (const item of cases) assert.equal(await next.link(item, false), null);
  assert.equal((await next.scope()).active, false);
  assert.equal((await next.finance()).active, false);
  console.log("D - free statements with/without rows, account only, old and current link clients");
  // Simulate a missing function in the disposable cluster. No structural rollback in production.
  await db`alter function public.owner_workspace_for_account_v12(uuid) rename to compat_delayed`;
  await verifyCatalog(db, false);
  await assert.rejects(next.account(cases[0]), /Não foi possível consultar/);
  await readReports(old, cases, "E");
  await db`alter function public.compat_delayed(uuid) rename to owner_workspace_for_account_v12`;
  await verifyCatalog(db, true);
  await readReports(next, cases, "D");
  await db`select c1.set_active(true,'Teste de compatibilidade em isolamento',c1.scope_version())`;
  for (const [version, handlers] of [
    ["B", old],
    ["D", next],
  ]) {
    await readReports(handlers, cases.slice(0, 2), version);
    assert.equal(await handlers.account(cases[2]), null);
    assert.equal(await handlers.link(cases[2]), null);
  }
  assert.deepEqual(
    await db`select id,md5(snapshot::text) as digest,revoked_at from owner_workspace_links order by id`,
    before,
  );
  console.log(
    "E - catalog veto, old reader, restored reader, guarded units denied, snapshots and links preserved",
  );
});
