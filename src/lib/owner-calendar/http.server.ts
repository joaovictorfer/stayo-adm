import { z } from "zod";
import { addDaysISO, localISODate } from "../local-date";
import { coreReader, validWindow } from "./core.server";
import {
  accessFor,
  digest,
  hash,
  linkDigest,
  PortalFailure,
  randomSecret,
  secret,
  sessionDigest,
  settings,
  uuid,
  type Access,
  type Settings,
} from "./security.server";
import { portalPage } from "./page.server";

const cookie = "__Host-stayo-owner";
const cookieOptions = "; Secure; HttpOnly; Path=/; SameSite=Strict";
const csrfFor = (session: string) => hash("owner-csrf:v1", session);
async function limiterKey(config: Settings, kind: "read" | "exchange", input: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(config.credential),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const bytes = await crypto.subtle.sign(
    "HMAC",
    key,
    enc.encode("owner-limit:v1:" + kind + ":" + input),
  );
  return Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, "0")).join("");
}
const errors = {
  400: "invalid_request",
  401: "invalid_access",
  403: "forbidden",
  404: "not_found",
  409: "review",
  412: "review",
  429: "limited",
  503: "unavailable",
};
type Deps = { config?: Settings; access?: Access; fetcher?: typeof fetch };
const pagePath = "/portal/proprietario";
const prefix = "/api/owner/v1/";
export async function ownerHttp(request: Request, deps: Deps = {}) {
  const request_id = crypto.randomUUID();
  const meta = { request_id };
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
    "X-Request-Id": request_id,
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  const clear = () => headers.set("Set-Cookie", cookie + "=" + cookieOptions + "; Max-Age=0");
  const reply = (data: unknown, status = 200) => Response.json({ data, meta }, { status, headers });
  try {
    const url = new URL(request.url);
    const config = deps.config ?? settings();
    if (!config || url.origin !== config.origin) throw new PortalFailure(404);
    const h = request.headers;
    if (url.pathname === pagePath && request.method === "GET" && !url.search) return portalPage();
    if (!url.pathname.startsWith(prefix)) throw new PortalFailure(404);
    const path = url.pathname.slice(prefix.length);
    const method = request.method;
    if (
      h.get("sec-fetch-site") !== "same-origin" ||
      h.get("x-stayo-portal") !== "1" ||
      (h.has("origin") && h.get("origin") !== config.origin) ||
      (method !== "GET" && h.get("origin") !== config.origin) ||
      ["authorization", "x-owner-subject", "x-owner-id", "x-owner-role"].some((name) => h.has(name))
    )
      throw new PortalFailure(403);
    if ((path !== "calendar" && url.search) || h.has("range")) throw new PortalFailure(400);
    const signal = AbortSignal.timeout(8000);
    const access = deps.access ?? accessFor(request_id, signal);
    const cookies = (h.get("cookie") ?? "")
      .split(";")
      .map((s) => s.trim())
      .filter((s) => s.startsWith(cookie + "="));
    if (cookies.length > 1) throw new PortalFailure(401);
    const session = secret.safeParse(cookies[0]?.slice(cookie.length + 1)).data;
    const session_hash = session ? await sessionDigest(session) : null;
    const exchange = method === "POST" && path === "sessions";
    let credential: { session_hash: string } | { token_hash: string };
    let refs: string[] = [];
    const today = localISODate();
    let from = addDaysISO(today, -7),
      until = addDaysISO(today, 42);
    if (exchange) {
      // Só habilitar atrás da borda que substitui CF-Connecting-IP. Nunca aceitar X-Forwarded-For.
      const ip = h.get("cf-connecting-ip");
      if (!ip || !z.string().ip().safeParse(ip).success) throw new PortalFailure();
      await access("rate", {
        kind: "exchange",
        key_hash: await limiterKey(config, "exchange", ip),
      });
      const size = Number(h.get("content-length"));
      if (
        !/^application\/json(?:;|$)/i.test(h.get("content-type") ?? "") ||
        size > 256 ||
        !request.body
      )
        throw new PortalFailure(400);
      const stream = request.body.getReader();
      let raw = "";
      while (true) {
        const chunk = await stream.read();
        if (chunk.done) break;
        if (raw.length + chunk.value.byteLength > 256) {
          void stream.cancel();
          throw new PortalFailure(400);
        }
        raw += new TextDecoder().decode(chunk.value);
      }
      const body = z
        .object({ token: secret })
        .strict()
        .safeParse(
          await Promise.resolve()
            .then(() => JSON.parse(raw))
            .catch(() => null),
        );
      if (!body.success) throw new PortalFailure(400);
      credential = { token_hash: await linkDigest(body.data.token) };
    } else {
      if (!session || !session_hash) throw new PortalFailure(401);
      if (method === "DELETE" && path === "session") {
        if (h.get("x-csrf-token") !== (await csrfFor(session))) throw new PortalFailure(403);
        await access("logout", { session_hash });
        clear();
        return new Response(null, { status: 204, headers });
      }
      if (method !== "GET" || !["calendar", "overview"].includes(path))
        throw new PortalFailure(404);
      if (path === "calendar") {
        const q = url.searchParams;
        from = q.get("from") ?? "";
        until = q.get("until") ?? "";
        refs = q.getAll("property");
        if (
          [...q.keys()].some((k) => !["from", "until", "property"].includes(k)) ||
          q.getAll("from").length !== 1 ||
          q.getAll("until").length !== 1 ||
          !validWindow(from, until) ||
          refs.length > 20 ||
          refs.some((r) => !digest.safeParse(r).success) ||
          new Set(refs).size !== refs.length
        )
          throw new PortalFailure(400);
      }
      if (h.get("x-owner-context") !== (await csrfFor(session))) throw new PortalFailure(401);
      await access("rate", {
        kind: "read",
        key_hash: await limiterKey(config, "read", session_hash),
      });
      credential = { session_hash };
    }
    const identity = await access("resolve", {
      ...credential,
      activity: !exchange && h.get("x-owner-activity") === "1",
    });
    const subject = uuid.parse(identity.core_owner_id);
    if (!identity.owner_id || config.reviewed[subject]?.localOwnerId !== identity.owner_id)
      throw new PortalFailure(409);
    const core = coreReader(config, subject, signal, deps.fetcher);
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const book = await core.portfolio();
        if (!book.ids.length) {
          await access("suspend", { ...credential, core_owner_id: subject });
          throw new PortalFailure(401);
        }
        const scope = {
          ...credential,
          core_owner_id: subject,
          access_revision: book.revision,
          property_ids: book.ids,
        };
        if (exchange) {
          const value = randomSecret();
          const csrf = await csrfFor(value);
          const granted = await access("exchange", {
            ...scope,
            session_hash: await sessionDigest(value),
            previous_hash: session_hash,
          });
          if (
            granted.core_owner_id !== subject ||
            granted.owner_id !== identity.owner_id ||
            !granted.expires_at ||
            !(Date.parse(granted.expires_at) > Date.now())
          )
            throw new PortalFailure();
          headers.set("Set-Cookie", cookie + "=" + value + cookieOptions);
          return reply({ csrf, expiresAt: granted.expires_at }, 201);
        }
        const properties = await core.calendar(book, session!, from, until, refs);
        if (book.ids.length > 20 && (await core.portfolio()).revision !== book.revision)
          throw new PortalFailure(412);
        const csrf = await csrfFor(session!);
        const end = await access("verify", scope);
        const now = Date.now();
        if (
          end.core_owner_id !== subject ||
          end.owner_id !== identity.owner_id ||
          !end.expires_at ||
          !(Date.parse(end.expires_at) > now) ||
          localISODate() !== today
        )
          throw new PortalFailure(409);
        // O primeiro lote pode vencer durante a consulta dos demais ou na
        // revalidação final. Nunca devolver "livre" ou movimentos vencidos.
        for (const property of properties) {
          if (!property.validThrough || Date.parse(property.validThrough) > now) continue;
          property.validThrough = null;
          for (const [day, night] of Object.entries(property.nights)) {
            if (night?.quality !== "verified") continue;
            property.nights[day] = {
              state: night.state === "free" ? "unknown" : night.state,
              quality: "stale",
              arrival: null,
              departure: null,
            };
          }
        }
        return reply({
          properties,
          from,
          until,
          today,
          now,
          csrf,
          expiresAt: end.expires_at,
        });
      } catch (e) {
        if (attempt === 0 && e instanceof PortalFailure && e.status === 412) continue;
        throw e;
      }
    }
    throw new PortalFailure();
  } catch (e) {
    const status = e instanceof PortalFailure ? (e.status === 412 ? 409 : e.status) : 503;
    if (status === 429) headers.set("Retry-After", "60");
    return Response.json(
      {
        error: {
          code: errors[status],
          retryable: status === 503 || status === 429 || status === 409,
        },
        meta,
      },
      { status, headers },
    );
  }
}
