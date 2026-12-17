import { describe, expect, it, vi } from "vitest";
import { addDaysISO, localISODate } from "../local-date";
import { ownerHttp } from "./http.server";
import {
  type Access,
  hash,
  PortalFailure,
  randomSecret,
  settings,
  linkDigest,
  sessionDigest,
} from "./security.server";

const origin = "https://portal.example";
const day = localISODate();
const until = addDaysISO(day, 2);
const calendar = "calendar?from=" + day + "&until=" + until;
function setup() {
  const owner = crypto.randomUUID(),
    subject = crypto.randomUUID(),
    id = crypto.randomUUID(),
    link = crypto.randomUUID();
  const revision = "b".repeat(64);
  const token = randomSecret(),
    session = randomSecret();
  const config = {
    origin,
    credential: "s2s-only",
    reviewed: { [subject]: { localOwnerId: owner, revision, labels: { [id]: "Serra A" } } },
  };
  const options = {
    empty: false,
    retry: 0,
    invalid: false,
    extra: false,
    expired: false,
    move: false,
    removed: false,
    broken: false,
    partial: false,
    refused: false,
    duplicated: false,
    first: false,
    emptyNight: false,
  };
  const access = vi.fn<Access>(async (action) => {
    if (action === "verify" && options.removed) throw new PortalFailure(401);
    return {
      ok: true,
      owner_id: owner,
      core_owner_id: subject,
      expires_at: new Date(Date.now() + 60000).toISOString(),
    };
  });
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(input.toString());
    const headers = new Headers(init?.headers);
    const meta = {
      api_version: "v1",
      request_id: headers.get("x-request-id"),
      complete: true,
      next_cursor: null,
    };
    if (options.refused) return new Response(null, { status: 401 });
    if (url.pathname.endsWith("/portfolio")) {
      const prop = {
        property_id: id,
        link_id: link,
        label: "Somente interno",
        role: "owner",
        valid_from: options.first ? day : addDaysISO(day, -1),
        valid_until: null,
        finance_review_allowed: false,
        calendar_allowed: true,
        rights_revision: revision,
      };
      return Response.json({
        meta: { ...meta, complete: !options.partial },
        data: {
          owner_id: options.invalid ? crypto.randomUUID() : subject,
          access_revision: options.move ? "c".repeat(64) : revision,
          properties: options.empty ? [] : options.duplicated ? [prop, prop] : [prop],
        },
      });
    }
    if (options.retry-- > 0) return new Response(null, { status: 412 });
    const from = url.searchParams.get("from")!,
      to = url.searchParams.get("until")!;
    const nights = [];
    for (let d = from; d < to; d = addDaysISO(d, 1))
      nights.push({
        date: d,
        quality: "verified",
        arrival: d === day,
        departure: d === day,
        state: d === day ? "occupied" : "free",
        ...(options.extra ? { guest_name: "não expor" } : {}),
      });
    if (options.broken) nights.pop();
    const now = Date.now();
    return Response.json({
      meta: { ...meta, as_of: new Date(now).toISOString() },
      data: {
        from,
        until: to,
        timezone: "America/Sao_Paulo",
        access_revision: revision,
        properties: [
          {
            property_id: options.emptyNight ? crypto.randomUUID() : id,
            calendar_revision: "d".repeat(64),
            coverage: "complete",
            last_reliable_at: new Date(now - 3000).toISOString(),
            valid_through: new Date(now + (options.expired ? -1 : 60000)).toISOString(),
            nights,
          },
        ],
      },
    });
  });
  async function call(
    path: string,
    method = "GET",
    headers: Record<string, string> = {},
    body?: unknown,
  ) {
    const url = new URL(path.startsWith("/") ? path : "/api/owner/v1/" + path, origin);
    return ownerHttp(
      new Request(url, {
        method,
        headers: {
          origin,
          "cf-connecting-ip": "192.0.2.1",
          "content-type": "application/json",
          "sec-fetch-site": "same-origin",
          "x-stayo-portal": "1",
          cookie: "__Host-stayo-owner=" + session,
          "x-owner-context": await hash("owner-csrf:v1", session),
          ...headers,
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
      { config, access, fetcher },
    );
  }
  return { config, options, owner, subject, id, token, session, revision, access, call, fetcher };
}

describe("Portal privado sem consulta financeira nem importação", () => {
  it("GET neutro, sem consumo de link, CSP, origem e configuração fechada", async () => {
    expect(settings({})).toBeNull();
    const f = setup();
    const r = await f.call("/portal/proprietario");
    const html = await r.text();
    expect(r.status).toBe(200);
    expect(r.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(html.indexOf("replaceState")).toBeLessThan(html.indexOf("portal.js"));
    expect(html).not.toContain("https:");
    expect(f.access).not.toHaveBeenCalled();
    expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("POST só com gesto explícito, gera segredo de sessão independente e usa só digests na base", async () => {
    const f = setup();
    const r = await f.call("sessions", "POST", {}, { token: f.token });
    const cookie = r.headers.get("set-cookie")!;
    expect(r.status).toBe(201);
    expect(cookie).toMatch(
      /^__Host-stayo-owner=[A-Za-z0-9_-]{43}; Secure; HttpOnly; Path=\/; SameSite=Strict$/,
    );
    expect(cookie).not.toContain(f.token);
    expect(JSON.stringify(f.access.mock.calls)).not.toContain(f.token);
    expect(f.access).toHaveBeenLastCalledWith(
      "exchange",
      expect.objectContaining({
        access_revision: f.revision,
        previous_hash: await sessionDigest(f.session),
        token_hash: await linkDigest(f.token),
        property_ids: [f.id],
      }),
    );
    expect((await r.json()).data.csrf).toMatch(/^[a-f0-9]{64}$/);
  });
  it.each([
    { origin: "https://third.example" },
    { "sec-fetch-site": "cross-site" },
    { "x-owner-subject": "qualquer" },
    { authorization: "Bearer x" },
    { "x-stayo-portal": "0" },
  ])("recusa origem ou credencial do navegador %j", async (headers) => {
    const f = setup();
    expect(
      (await f.call("sessions", "POST", headers as Record<string, string>, { token: f.token }))
        .status,
    ).toBe(403);
    expect(f.access).not.toHaveBeenCalled();
  });
  it("recusa payload grande, campo extra e duplicidade de cookie", async () => {
    const f = setup();
    for (const body of [{ token: f.token, role: "owner" }, { token: "a".repeat(300) }])
      expect((await f.call("sessions", "POST", {}, body)).status).toBe(400);
    expect(
      (await f.call(calendar, "GET", { cookie: "__Host-stayo-owner=x; __Host-stayo-owner=y" }))
        .status,
    ).toBe(401);
    expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("responde sem UUID, PII, tokens, valores ou texto interno e revalida até o fim", async () => {
    const f = setup();
    const r = await f.call(calendar);
    expect(r.status).toBe(200);
    const data = await r.json();
    const raw = JSON.stringify(data);
    for (const field of [
      f.id,
      f.subject,
      f.owner,
      f.session,
      "s2s-only",
      "Somente interno",
      "finance",
      "guest",
    ])
      expect(raw).not.toContain(field);
    expect(data.data.properties[0].nights[day]).toMatchObject({
      state: "occupied",
      arrival: true,
      departure: true,
    });
    expect(data.data.properties[0].label).toBe("Serra A");
    expect(f.access).toHaveBeenCalledWith("resolve", expect.objectContaining({ activity: false }));
    expect(f.access).toHaveBeenLastCalledWith(
      "verify",
      expect.objectContaining({ property_ids: [f.id], access_revision: f.revision }),
    );
    expect(f.fetcher).toHaveBeenCalledTimes(2);
    const [url, init] = f.fetcher.mock.calls[1]!;
    expect(new URL(url.toString()).pathname).toBe("/api/v1/owner-portal/calendar");
    expect(init).toMatchObject({
      method: "GET",
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
    });
    expect(new Headers(init?.headers).get("if-match")).toBe('"' + f.revision + '"');
    expect(r.headers.get("cache-control")).toContain("no-store");
    const ref = data.data.properties[0].ref;
    expect((await f.call(calendar + "&property=" + ref)).status).toBe(200);
    expect(
      (await f.call(calendar + "&property=" + ref + "&property=" + "d".repeat(64))).status,
    ).toBe(404);
    const other = randomSecret();
    expect(
      (
        await f.call(calendar + "&property=" + ref, "GET", {
          cookie: "__Host-stayo-owner=" + other,
          "x-owner-context": await hash("owner-csrf:v1", other),
        })
      ).status,
    ).toBe(404);
  });
  it.each([
    "extra",
    "partial",
    "invalid",
    "duplicated",
    "broken",
    "refused",
    "emptyNight",
  ] as const)(
    "resposta incompleta, adicional ou incorreta de %s bloqueia a carteira",
    async (key) => {
      const f = setup();
      f.options[key] = true;
      const r = await f.call(calendar);
      expect(r.status).toBe(503);
      expect(await r.text()).not.toContain("properties");
      expect(f.access.mock.calls.some(([action]) => action === "suspend")).toBe(false);
    },
  );
  it("recusa sessão revogada durante a consulta, revisão sem aprovação e aba de outro link", async () => {
    const f = setup();
    f.options.removed = true;
    expect((await f.call(calendar)).status).toBe(401);
    f.options.move = true;
    expect((await f.call(calendar)).status).toBe(409);
    expect((await f.call(calendar, "GET", { "x-owner-context": "outra-aba" })).status).toBe(401);
  });
  it("carteira completamente vazia suspende a geração, sem encerrar na indisponibilidade", async () => {
    const f = setup();
    f.options.empty = true;
    expect((await f.call("overview")).status).toBe(401);
    expect(f.access).toHaveBeenLastCalledWith(
      "suspend",
      expect.objectContaining({ core_owner_id: f.subject }),
    );
  });
  it("recusa cookie sem contexto e identidade local reatribuída antes de consultar o Core", async () => {
    const f = setup();
    for (const path of ["overview", calendar]) {
      expect((await f.call(path, "GET", { "x-owner-context": "" })).status).toBe(401);
      expect(
        (await f.call(path, "GET", { cookie: "__Host-stayo-owner=" + randomSecret() })).status,
      ).toBe(401);
    }
    expect(f.access).not.toHaveBeenCalled();
    f.config.reviewed[f.subject]!.localOwnerId = crypto.randomUUID();
    expect((await f.call("sessions", "POST", {}, { token: f.token })).status).toBe(409);
    expect((await f.call("overview")).status).toBe(409);
    expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("descarta Livre e movimentos se a prova vence na verificação final", async () => {
    const f = setup();
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      const original = f.access.getMockImplementation()!;
      f.access.mockImplementation(async (action, args) => {
        if (action === "verify") clock.mockReturnValue(now + 60_001);
        return original(action, args);
      });
      const res = await f.call(calendar);
      expect(res.status).toBe(200);
      const { data } = await res.json();
      expect(data.now).toBe(now + 60_001);
      const p = data.properties[0];
      expect(p.validThrough).toBeNull();
      expect(p.nights[day]).toEqual({
        arrival: null,
        departure: null,
        state: "occupied",
        quality: "stale",
      });
      expect(p.nights[addDaysISO(day, 1)]).toEqual({
        arrival: null,
        departure: null,
        state: "unknown",
        quality: "stale",
      });
    } finally {
      clock.mockRestore();
    }
  });
  it("expiração preserva somente impedimentos, sem movimentos nem Livre", async () => {
    const f = setup();
    f.options.expired = true;
    const r = await f.call(calendar);
    const { nights } = (await r.json()).data.properties[0];
    expect(nights[day]).toMatchObject({
      arrival: null,
      departure: null,
      state: "occupied",
      quality: "stale",
    });
    expect(nights[addDaysISO(day, 1)].state).toBe("unknown");
  });
  it("oculta dias antes do vínculo, inclusive o movimento de saída anterior", async () => {
    const f = setup();
    f.options.first = true;
    const r = await f.call("overview");
    const { nights } = (await r.json()).data.properties[0];
    expect(nights[day].departure).toBeNull();
    expect(nights[addDaysISO(day, -1)].state).toBe("unknown");
  });
  it("reinicia a carteira uma única vez após 412", async () => {
    const f = setup();
    f.options.retry = 1;
    expect((await f.call(calendar)).status).toBe(200);
    expect(f.fetcher).toHaveBeenCalledTimes(4);
    f.options.retry = 2;
    expect((await f.call(calendar)).status).toBe(409);
    expect(f.fetcher).toHaveBeenCalledTimes(8);
  });
  it("limita intervalo, impede editar e protege saída", async () => {
    const f = setup();
    for (const q of ["&owner_id=x", "&from=" + day, "&property=" + f.id])
      expect((await f.call(calendar + q)).status).toBe(400);
    expect((await f.call("calendar?from=" + day + "&until=" + addDaysISO(day, 94))).status).toBe(
      400,
    );
    expect((await f.call("session", "DELETE")).status).toBe(403);
    const { csrf } = (await (await f.call("overview")).json()).data;
    const r = await f.call("session", "DELETE", { "x-csrf-token": csrf });
    expect(r.status).toBe(204);
    expect(r.headers.get("set-cookie")).toContain("Max-Age=0");
  });
});
