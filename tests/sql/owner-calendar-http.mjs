// Opcional. Executar no mesmo PostgreSQL sintético de owner-calendar-access.mjs.
// Usa os dois handlers de HTTP com transporte em memória e repositório Core sintético.
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export async function checkHttp({ root, sql, base, call, allow, owner, core, a, b }) {
  const fromCore = (file) => import(pathToFileURL(resolve(root, "src", file)).href);
  const { ownerHttp } = await import("../../src/lib/owner-calendar/http.server.ts");
  const { randomSecret, linkDigest, PortalFailure } =
    await import("../../src/lib/owner-calendar/security.server.ts");
  const { addDaysISO, localISODate } = await import("../../src/lib/local-date.ts");
  const { handleOwnerPortal } = await fromCore("server/api-v1/owner-portal.server.ts");
  const { projectOwnerNights } = await fromCore("server/api-v1/owner-nights.server.ts");
  const { generateApiToken, OWNER_PORTAL_SCOPE, OWNER_PORTAL_SLUG } =
    await fromCore("lib/api-v1/core.ts");

  const now = new Date();
  const today = localISODate(now);
  const credential = await generateApiToken();
  const principal = {
    token_id: randomUUID(),
    token_hash: credential.hash,
    token_scopes: [OWNER_PORTAL_SCOPE],
    expires_at: new Date(+now + 3600000).toISOString(),
    token_revoked_at: null,
    application_id: randomUUID(),
    application_slug: OWNER_PORTAL_SLUG,
    application_status: "active",
    application_scopes: [OWNER_PORTAL_SCOPE],
    application_revoked_at: null,
  };
  const rows = [a, b].map((property_id, i) => ({
    id: randomUUID(),
    property_id,
    owner_id: core,
    status: "ativo",
    role: "proprietario",
    start_date: "2020-01-01",
    end_date: null,
    ownership_percent: 100,
    payout_percent: 100,
    receives_payout: true,
    default_beneficiary_id: null,
    updated_at: now.toISOString(),
    owner: { id: core, is_active: true, deleted_at: null, updated_at: now.toISOString() },
    property: { id: property_id, status: "active", code: "TEST-" + i },
  }));
  const deps = {
    auth: {
      findToken: async () => principal,
      rateLimit: async () => ({ allowed: true, resetAt: "" }),
      logEvent: async () => {},
      touch: async () => {},
    },
    links: async () => ({ rows, count: rows.length }),
    nights: async (items, from, until, at) =>
      Promise.all(items.map((item) => projectOwnerNights(item, from, until, at, []))),
  };
  const link = randomSecret();
  const origin = "https://portal.test";
  const access = async (action, args) => {
    const result = await call(action, args);
    if (!result.ok)
      throw new PortalFailure(
        { scope: 409, invalid: 401, limited: 429, forbidden: 403 }[result.code],
      );
    return result;
  };
  const calls = [];
  const change = async () =>
    sql`update implementation_owners set role='representante' where owner_id=${owner}`;
  let duringRead = false;
  const transport = async (url, init) => {
    const target = new URL(url);
    target.host = "core.test";
    const path = target.pathname.split("/").pop();
    calls.push(path);
    const response = await handleOwnerPortal(new Request(target, init), path, deps);
    if (duringRead && path === "calendar") await change();
    return response;
  };
  const portfolio = await transport("https://core.test/api/v1/owner-portal/portfolio", {
    headers: {
      authorization: "Bearer " + credential.token,
      "X-Request-Id": randomUUID(),
      "X-Owner-Subject": core,
    },
  });
  assert.equal(portfolio.status, 200);
  const revision = (await portfolio.json()).data.access_revision;
  const config = {
    origin,
    credential: credential.token,
    reviewed: {
      [core]: { localOwnerId: owner, revision, labels: { [a]: "Teste A", [b]: "Teste B" } },
    },
  };
  const send = (path, headers = {}, body) =>
    ownerHttp(
      new Request(origin + "/api/owner/v1/" + path, {
        method: body ? "POST" : "GET",
        headers: { origin, "Sec-Fetch-Site": "same-origin", "X-Stayo-Portal": "1", ...headers },
        body,
      }),
      { config, access, fetcher: transport },
    );

  await sql`insert into implementation_owners(implementation_id,owner_id) select id,owner_id from implementation_projects where code='A'`;
  allow(
    await call("issue", {
      ...base,
      core_owner_id: core,
      property_ids: [a, b],
      access_revision: revision,
      token_hash: await linkDigest(link),
    }),
  );
  const open = () =>
    send(
      "sessions",
      { "CF-Connecting-IP": "192.0.2.1", "Content-Type": "application/json" },
      JSON.stringify({ token: link }),
    );
  const response = await open();
  assert.equal(response.status, 201);
  const headers = {
    cookie: response.headers.get("set-cookie").split(";")[0],
    "X-Owner-Context": (await response.json()).data.csrf,
  };
  const path = "calendar?from=" + today + "&until=" + addDaysISO(today, 7);
  const clean = await send(path, headers);
  assert.equal(clean.status, 200);
  const released = (await clean.json()).data.properties;
  assert.equal(released.length, 2);
  const nights = released.flatMap((p) => Object.values(p.nights));
  assert.equal(nights.length, 14);
  assert.ok(nights.every((n) => n.state === "unknown"));
  const review = async (res) => {
    assert.equal(res.status, 409);
    assert.equal(res.headers.get("set-cookie"), null);
    assert.match(res.headers.get("cache-control"), /no-store/);
    const body = await res.json();
    assert.deepEqual(Object.keys(body).sort(), ["error", "meta"]);
    assert.equal(body.error.code, "review");
    for (const hidden of [owner, core, a, b, link, credential.token, "Teste A", "Teste B"])
      assert.ok(!JSON.stringify(body).includes(hidden));
  };
  const prior = calls.length;
  duringRead = true;
  await review(await send(path, headers));
  assert.deepEqual(calls.slice(prior), ["portfolio", "calendar"]);
  duringRead = false;
  const blocked = calls.length;
  await review(await send("overview", headers));
  await review(await send(path, headers));
  await review(await open());
  assert.equal(calls.length, blocked);
  allow(await call("revoke", base));
  assert.equal((await send(path, headers)).status, 401);
  await sql`delete from implementation_owners where owner_id=${owner}`;
  console.log(
    "OK · RPC e HTTP Admin + Core, 2 imóveis, 14 noites sem prova, divergência durante a consulta, acesso recusado antes de nova leitura",
  );
}
