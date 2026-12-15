// Isolated transport for the exact cron handler. No external URL, key, account or fixture is read.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import ts from "typescript";
import { createClient } from "@supabase/supabase-js";

export const main = "e10184905c807ee7f941e59423ba8c401e231cc9";
export const previous = "fafa23cb5a7847589a2e9fbc56c6f6380e488759";
export function readSource(ref, file) {
  return ref
    ? execFileSync("git", ["show", ref + ":" + file], { cwd: root, encoding: "utf8" })
    : readFileSync(join(root, file), "utf8");
}
const root = fileURLToPath(new URL("../../", import.meta.url));
const deps = createRequire(import.meta.url);
const host = "https://job.invalid";
const tables = new Set([
  "implementation_projects",
  "implementation_contract_conditions",
  "payout_reservations",
  "payout_transfers",
  "op_tasks",
]);

// The Supabase client builds the real PostgREST request. Translate only the subset used by
// sync.server into parameterized SQL. Each call commits independently, with the actual role.
// SQL errors go back to the handler. An unexpected protocol change fails the test.
async function execute(tx, url, method, body) {
  if (url.pathname === "/rest/v1/rpc/c1_review_scope" && method === "POST") {
    return (await tx`select public.c1_review_scope() as scope`)[0].scope;
  }
  const table = url.pathname.slice("/rest/v1/".length);
  assert.ok(tables.has(table), "unexpected database request " + table);
  const where = [tx`true`];
  const fields = url.searchParams.get("select") ?? "*";
  const limit = Number(url.searchParams.get("limit") ?? 1000);
  for (const [key, value] of url.searchParams) {
    if (["select", "limit"].includes(key)) continue;
    if (value === "not.is.null") where.push(tx`${tx(key)} is not null`);
    else {
      assert.ok(value.startsWith("eq."));
      // Keep all six fractional digits of PostgREST timestamps. The driver's
      // JS Date encoder would otherwise truncate the optimistic version to ms.
      where.push(
        key === "updated_at"
          ? tx`updated_at = ${value.slice(3)}::text::timestamptz`
          : tx`${tx(key)} = ${value.slice(3)}`,
      );
    }
  }
  const filter = where.reduce((a, b) => tx`${a} and ${b}`);
  if (method === "GET") {
    const rows = await tx`select to_jsonb(r) as row, count(*) over() as total from (
      select ${fields === "*" ? tx`*` : tx(fields.split(","))} from ${tx(table)}
       where ${filter} order by 1
    ) r limit ${limit}`;
    return { data: rows.map((r) => r.row), count: Number(rows[0]?.total ?? 0) };
  }
  assert.equal(table, "payout_reservations");
  // An accidental table-wide change in the handler must not look like a successful test.
  if (method !== "POST") assert.ok(where.length > 1);
  if (method === "DELETE") return tx`delete from payout_reservations where ${filter} returning id`;
  const value = JSON.parse(body);
  if (Array.isArray(value.missing_amounts))
    value.missing_amounts = tx.array(value.missing_amounts, 25);
  if (method === "POST") return tx`insert into payout_reservations ${tx(value)} returning id`;
  assert.equal(method, "PATCH");
  return tx`update payout_reservations set ${tx(value)} where ${filter} returning id`;
}

function supabase(db, counters, operations = false) {
  return createClient(host, "synthetic", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(input);
        counters.calls++;
        try {
          assert.equal(url.origin, host);
          assert.ok(url.pathname.startsWith("/rest/v1/"));
          if (url.pathname.endsWith("c1_review_scope")) counters.scopes++;
          if (counters.options?.latency) await sleep(counters.options.latency);
          const write = url.pathname.endsWith("payout_reservations") && init.method !== "GET";
          if (write) {
            counters.writes++;
            counters.attempts?.push(url.searchParams.get("id")?.slice(3));
          }
          const reply = await db.begin(async (tx) => {
            if (operations) {
              await tx`set local role authenticated`;
              await tx`select set_config('request.jwt.claim.sub',fixture_id('operations')::text,true)`;
            } else await tx`set local role service_role`;
            return execute(tx, url, init.method, init.body);
          });
          const rows = init.method === "GET" ? reply.data : reply;
          if (write) counters.committed?.push(...rows.map((r) => r.id));
          const headers = new Headers(init.headers);
          const single = headers.get("accept")?.includes("vnd.pgrst.object");
          if (single) assert.equal(rows.length, 1);
          const exact = headers.get("prefer")?.includes("count=exact");
          const range = rows.length ? "0-" + (rows.length - 1) : "*";
          return Response.json(single ? rows[0] : rows, {
            headers: exact ? { "Content-Range": range + "/" + reply.count } : {},
          });
        } catch (error) {
          if (!error.severity) counters.protocol.push(error.message);
          else counters.pgErrors.push(error.code);
          return Response.json({ message: error.message, code: error.code }, { status: 400 });
        }
      },
    },
  });
}

// Use TypeScript as the loader so main is read straight from its reviewed Git object.
// The only integration seams are the database transport above, synthetic Core and the clock.
// All modules reachable from the entry point must be local or explicitly permitted.
function loadHandler(ref, client, fetcher, secret) {
  class JobDate extends Date {
    constructor(...params) {
      super(...(params.length ? params : ["2026-12-15T15:00:00Z"]));
    }
  }
  const modules = new Map([["src/integrations/supabase/client.server", { supabaseAdmin: client }]]);
  const sandbox = {
    Date: JobDate,
    Request,
    DOMException,
    AbortSignal,
    setTimeout,
    clearTimeout,
    Headers,
    Response,
    Buffer,
    URL,
    Intl,
    process: { env: { LOVABLE_CRON_SECRET: secret, STAYO_API_TOKEN: "synthetic" } },
  };
  function load(name) {
    if (modules.has(name)) return modules.get(name);
    if (["zod", "node:crypto", "@tanstack/react-router"].includes(name)) return deps(name);
    assert.match(name, /^src\/[a-zA-Z0-9.\/-]+$/);
    const file = name + ".ts";
    const source = readSource(ref, file);
    const js = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText;
    const out = {};
    modules.set(name, out);
    const requireLocal = (path) =>
      load(
        path.startsWith(".") ? normalize(join(dirname(name), path)) : path.replace(/^@\//, "src/"),
      );
    runInNewContext(js, { ...sandbox, exports: out, require: requireLocal }, { filename: file });
    return out;
  }
  // Exercise the real HTTP envelope parser from the selected revision. The VM
  // has no ambient fetch and only the injected transport can answer requests.
  const http = "src/lib/stayo-central/http.server";
  const core = load(http).createCentralHttp({ token: "synthetic", fetcher });
  modules.set(http, { createCentralHttp: () => core });
  // Do not charge Git or compilation time to either variant.
  const { syncProjectMonth } = load("src/lib/stayo-central/sync.server");
  const post = load("src/routes/api/public/jobs/sync-reservations").Route.options.server.handlers
    .POST;
  return { syncProjectMonth, post, core, load };
}

// Share the VM and the same network isolation with the C1-only installation test.
export function ownerProbe(service, fetcher) {
  const { load } = loadHandler(null, service, fetcher, randomUUID());
  const { gate } = load("src/lib/stayo-central/sync.server");
  const { handleOwnerImport } = load("src/lib/stayo-central/owner-import.server");
  return async (context, step) => handleOwnerImport(context, await gate(context, "owners"), step);
}

function syntheticCore(stays, counters) {
  const byID = new Map(stays.map((row) => [row.id, row]));
  const meta = { request_id: "synthetic", api_version: "v1" };
  const headers = { "x-api-version": "v1", "x-request-id": meta.request_id };
  const reply = (data) => Response.json({ data, meta }, { headers });
  return async (input, init) => {
    counters.core++;
    if (counters.options?.latency) await sleep(counters.options.latency);
    const url = new URL(input);
    const path = url.pathname.replace(/^\/api\/v1/, "");
    if (init.method !== "GET" || url.origin !== "https://guia.stayogramado.com.br") {
      counters.protocol.push("unexpected Core method or origin");
      return new Response(null, { status: 400 });
    }
    if (path === "/admin/reservations") {
      const property = url.searchParams.get("property_id");
      counters.projects.push(property);
      const limit = Number(url.searchParams.get("limit"));
      if (limit !== 100 || url.searchParams.has("cursor"))
        counters.protocol.push("unexpected page");
      const items = stays
        .filter((r) => r.property_id === property)
        .map((row, i) => ({
          id: row.id,
          property_id: row.property_id,
          channel: row.channel,
          reservation_code: null,
          external_reservation_id: null,
          guest_name: null,
          checkin_date: row.checkin_date,
          checkout_date: row.checkout_date,
          updated_at: new Date(Date.UTC(2026, 11, 15, 12, 0, 0, 999 - i)).toISOString(),
          status: counters.options?.cancel === row.id ? "cancelled" : "confirmed",
          cancelled_at: counters.options?.cancel === row.id ? "2026-12-14T12:00:00Z" : null,
          is_block: false,
        }));
      const count = items.length + Number(counters.options?.badCount === property);
      return reply({ items, page: { limit, count, has_more: false, next_cursor: null } });
    }
    const match = path.match(/^\/admin\/reservations\/([a-f\d-]+)\/statement$/);
    const row = byID.get(match?.[1] ?? path.replace(/^\/finance\/receivables\//, ""));
    if (!row) {
      counters.protocol.push("unexpected Core request");
      return new Response(null, { status: 400 });
    }
    if (match)
      return reply({
        reservation: { id: row.id },
        property: { id: row.property_id },
        titular_guest: {
          status: "resolved",
          name: "Sintético",
          document_visibility: "sensitive_scope",
          document_status: "non_cpf_document",
          cpf: null,
          document: "SYNTHETIC",
          identity: { version: 1, source: "reservation", source_id: row.id },
        },
      });
    if (counters.options?.missingReceivable === row.id)
      return Response.json(
        { error: { code: "not_found" }, meta },
        {
          status: 404,
          headers,
        },
      );
    return reply({
      reservation_id: row.id,
      financial_completeness: "complete",
      field_status: {
        gross: "known",
        cleaning: "confirmed_zero",
        channel_commission: "confirmed_zero",
      },
      values: {
        gross: { cents: row.amount },
        cleaning: { cents: 0 },
        channel_commission: { cents: 0 },
      },
      missing_fields: [],
      direct_payout: { payout_status: "not_applicable" },
    });
  };
}

export function job(db, ref, stays) {
  const counters = {};
  const secret = randomUUID();
  const { post } = loadHandler(ref, supabase(db, counters), syntheticCore(stays, counters), secret);
  const path = host + "/api/public/jobs/sync-reservations";
  return async (options = {}) => {
    Object.assign(counters, {
      options,
      attempts: [],
      committed: [],
      calls: 0,
      scopes: 0,
      writes: 0,
      core: 0,
      projects: [],
      protocol: [],
      pgErrors: [],
    });
    assert.equal((await post({ request: new Request(path, { method: "POST" }) })).status, 401);
    assert.equal(counters.calls + counters.core, 0);
    const request = new Request(path, {
      method: "POST",
      headers: { authorization: "Bearer " + secret },
    });
    const start = performance.now();
    const response = await post({ request });
    const ms = Math.round((performance.now() - start) * 10) / 10;
    assert.deepEqual(counters.protocol, []);
    return { ms, status: response.status, ...counters, result: await response.json() };
  };
}

/** Exercise the monthly writer as operations. Run only inside the harness transaction. */
export async function operationsMonth(db, ref, stays, project) {
  const baseline = ref === main;
  const counters = {
    calls: 0,
    scopes: 0,
    writes: 0,
    core: 0,
    projects: [],
    protocol: [],
    pgErrors: [],
  };
  const client = supabase(db, counters, true);
  const { syncProjectMonth, core } = loadHandler(
    ref,
    client,
    syntheticCore(stays, counters),
    randomUUID(),
  );
  const visibility = await client
    .from("payout_transfers")
    .select("competence")
    .eq("implementation_id", project.id);
  assert.equal(visibility.error, null);
  assert.deepEqual(visibility.data, []);
  const result = await syncProjectMonth({ supabase: client }, core, project, "2027-01");
  assert.deepEqual(counters.protocol, []);
  assert.deepEqual(counters.pgErrors, baseline ? [] : ["PT409"]);
  assert.equal(result.updated, baseline ? 1 : 0);
  assert.equal(result.protected, baseline ? 0 : 1);
}
