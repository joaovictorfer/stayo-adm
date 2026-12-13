import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { createCentralHttp } from "./http.server";
import {
  CENTRAL_BASE_URL,
  healthSchema,
  listEnvelope,
  referenceSchema,
  reservationMinimumSchema,
  whoamiTransportSchema,
  filtersSchema,
  detailSchema,
  querySchema,
} from "./contracts";
import { previewMapping, nextIncrementalSince } from "./mapping";
const id = "11111111-1111-4111-8111-111111111111",
  propertyId = "22222222-2222-4222-8222-222222222222";
const meta = { request_id: "req_fixture", api_version: "v1" };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
const page = (ids: string[], cursor: string | null = null) => ({
  data: {
    items: ids.map((id) => ({ id })),
    page: { limit: 10, count: ids.length, has_more: !!cursor, next_cursor: cursor },
  },
  meta,
});
const http = (
  fetcher: typeof fetch,
  extra: Partial<Parameters<typeof createCentralHttp>[0]> = {},
) =>
  createCentralHttp({
    token: "fixture-credential-not-a-provider-token",
    fetcher,
    wait: async () => {},
    random: () => 0,
    ...extra,
  });
describe("Central HTTP — contract-independent transport", () => {
  it("bounds stalled JSON body and classifies timeout", async () => {
    const f = vi.fn(
      async () =>
        ({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: () => new Promise(() => {}),
        }) as Response,
    );
    expect(await http(f, { timeoutMs: 5 }).get("/health", healthSchema)).toMatchObject({
      kind: "timeout",
    });
    expect(f).toHaveBeenCalledTimes(3);
  });
  it("JSON rejection logs no exception body", async () => {
    const log = vi.fn();
    const f = vi.fn(
      async () =>
        ({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => {
            throw new Error("private exception");
          },
        }) as unknown as Response,
    );
    expect(await http(f, { log }).get("/health", healthSchema)).toMatchObject({
      kind: "invalid_response",
    });
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain("private exception");
  });
  it("total operation deadline prevents another request", async () => {
    let clock = 0;
    const f = vi.fn(async () => {
      clock = 60000;
      throw new Error("network");
    });
    expect(await http(f, { now: () => clock }).get("/health", healthSchema)).toMatchObject({
      kind: "timeout",
    });
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("uses fixed origin, GET, server credential, timeout and refuses redirects", async () => {
    const f = vi.fn(async () => json({ data: { status: "ok" }, meta }));
    const result = await http(f).get("/health", healthSchema);
    expect(result.ok).toBe(true);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${CENTRAL_BASE_URL}/health`);
    expect(init.method).toBe("GET");
    expect(init.redirect).toBe("manual");
    expect(init.cache).toBe("no-store");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(init.headers).get("Authorization")).toBe(
      "Bearer fixture-credential-not-a-provider-token",
    );
  });
  it("absence of token performs no request", async () => {
    const f = vi.fn();
    expect(await createCentralHttp({ fetcher: f }).get("/health", healthSchema)).toMatchObject({
      ok: false,
      kind: "not_configured",
    });
    expect(f).not.toHaveBeenCalled();
  });
  it("rejects alternate origin before sending credentials", async () => {
    const f = vi.fn();
    expect(
      await http(f, { baseUrl: "https://example.org" }).get("/health", healthSchema),
    ).toMatchObject({ kind: "invalid_origin" });
    expect(f).not.toHaveBeenCalled();
  });
  it("rejects arbitrary endpoints and commercial writes", async () => {
    const f = vi.fn();
    expect(await http(f).get("/sync/events/ack", z.unknown())).toMatchObject({
      kind: "invalid_origin",
    });
    expect(f).not.toHaveBeenCalled();
  });
  it("401 stops without retry", async () => {
    const f = vi.fn(async () => json({ error: { message: "private payload" } }, 401));
    expect(await http(f).get("/system/whoami", whoamiTransportSchema)).toMatchObject({
      kind: "unauthorized",
      status: 401,
    });
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("403 stops without retry", async () => {
    const f = vi.fn(async () => json({}, 403));
    expect(await http(f).get("/admin/owners", listEnvelope(referenceSchema))).toMatchObject({
      kind: "forbidden",
    });
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("404 is missing resource, not an empty list or cancellation", async () => {
    const f = vi.fn(async () => json({}, 404));
    const result = await http(f).get(`/admin/reservations/${id}`, referenceSchema);
    expect(result).toMatchObject({ ok: false, kind: "not_found", status: 404 });
    expect(f).toHaveBeenCalledTimes(1);
    expect("data" in result).toBe(false);
  });
  it("redirect response is rejected without following or repeating", async () => {
    const f = vi.fn(
      async () => new Response(null, { status: 302, headers: { Location: "https://example.org" } }),
    );
    expect(await http(f).get("/health", healthSchema)).toMatchObject({
      kind: "invalid_response",
      status: 302,
    });
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("retries 5xx at most three attempts", async () => {
    const f = vi.fn(async () => json({}, 503));
    expect(await http(f).get("/health", healthSchema)).toMatchObject({ kind: "unavailable" });
    expect(f).toHaveBeenCalledTimes(3);
  });
  it("network failure is safe and bounded", async () => {
    const f = vi.fn(async () => {
      throw new Error("never surface underlying payload");
    });
    expect(await http(f).get("/health", healthSchema)).toMatchObject({ kind: "network" });
    expect(f).toHaveBeenCalledTimes(3);
  });
  it("timeouts are classified and bounded", async () => {
    const f = vi.fn(async () => {
      throw new DOMException("timeout", "TimeoutError");
    });
    expect(await http(f).get("/health", healthSchema)).toMatchObject({ kind: "timeout" });
    expect(f).toHaveBeenCalledTimes(3);
  });
  it("429 honors Retry-After plus backoff", async () => {
    let n = 0;
    const waits: number[] = [];
    const f = vi.fn(async () =>
      ++n === 1 ? json({}, 429, { "Retry-After": "2" }) : json({ data: { status: "ok" }, meta }),
    );
    expect(
      (
        await http(f, {
          wait: async (ms) => {
            waits.push(ms);
          },
        }).get("/health", healthSchema)
      ).ok,
    ).toBe(true);
    expect(waits).toEqual([2000]);
  });
  it("long rate wait returns pending instead of violating Retry-After", async () => {
    const f = vi.fn(async () => json({}, 429, { "Retry-After": "60" }));
    expect(await http(f).get("/health", healthSchema)).toMatchObject({
      kind: "rate_limited",
      retryAfterMs: 60000,
    });
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("respects date-form Retry-After", async () => {
    const f = vi.fn(async () => json({}, 429, { "Retry-After": "Wed, 21 Oct 2026 20:01:00 GMT" }));
    expect(
      await http(f, { now: () => Date.parse("2026-10-21T20:00:00Z") }).get("/health", healthSchema),
    ).toMatchObject({ retryAfterMs: 60000 });
  });
  it("propagates request id without personal error body", async () => {
    const f = vi.fn(async () =>
      json({ error: { message: "private body" } }, 403, { "X-Request-Id": "req_safe" }),
    );
    const result = await http(f).get("/health", healthSchema);
    expect(result.requestId).toBe("req_safe");
    expect(JSON.stringify(result)).not.toContain("private body");
  });
  it("invalid JSON contract fails closed", async () => {
    const f = vi.fn(async () => json({ data: { status: "unknown" }, meta }));
    expect(await http(f).get("/health", healthSchema)).toMatchObject({ kind: "invalid_response" });
  });
  it("follows cursor until has_more is false", async () => {
    let n = 0;
    const f = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      json(++n === 1 ? page([id], "opaque-cursor") : page([propertyId])),
    );
    const result = await http(f).pages("properties", { updated_since: "2026-10-01T00:00:00Z" });
    expect(result).toMatchObject({
      ok: true,
      data: { items: [{ id }, { id: propertyId }], pages: 2 },
    });
    expect(String(f.mock.calls[1]?.[0])).toContain("cursor=opaque-cursor");
  });
  it("duplicate provider IDs reject round and do not advance checkpoint", async () => {
    let n = 0;
    const f = vi.fn(async () => json(++n === 1 ? page([id], "next") : page([id])));
    expect(await http(f).pages("owners")).toMatchObject({ kind: "pagination" });
  });
  it("repeated cursor rejects round", async () => {
    let n = 0;
    const f = vi.fn(async () => json(page([++n === 1 ? id : propertyId], "same")));
    expect(await http(f).pages("reservations")).toMatchObject({ kind: "pagination" });
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("log projection excludes payload, token, and filters", async () => {
    const log = vi.fn();
    await http(
      vi.fn(async () => json({ data: { status: "ok" }, meta })),
      { log },
    ).get("/health", healthSchema);
    const keys = Object.keys(log.mock.calls[0]?.[0] || {});
    expect(keys.sort()).toEqual(["attempt", "endpoint", "kind", "requestId", "status"].sort());
    expect(JSON.stringify(log.mock.calls)).not.toContain("fixture-credential");
  });
});
describe("Minimal guaranteed handoff projections — full OpenAPI remains required", () => {
  it("property UUID reference accepts no undocumented fields", () => {
    expect(referenceSchema.parse({ id, capacity: 4, private_access: "omit" })).toEqual({ id });
  });
  it("owner UUID reference strips contacts", () => {
    expect(referenceSchema.parse({ id, email: "private@example.org" })).toEqual({ id });
  });
  it("reservation matches literal partial example from handoff", () => {
    expect(
      reservationMinimumSchema.parse({
        id,
        reservation_code: "RSV-FIXTURE",
        property_id: propertyId,
        guest_name: "Hóspede Exemplo",
        checkin_date: "2026-11-01",
        checkout_date: "2026-11-03",
        nights: 2,
        web_checkin_status: "approved",
        is_block: false,
      }),
    ).toMatchObject({ id, property_id: propertyId, nights: 2 });
  });
  it("missing optional fields are accepted without fabrication", () => {
    expect(reservationMinimumSchema.parse({ id })).toMatchObject({ id });
    expect(reservationMinimumSchema.parse({ id }).reservation_code).toBeUndefined();
  });
  it("block never exposes guest name", () =>
    expect(
      reservationMinimumSchema.parse({ id, is_block: true, guest_name: "Must not show" })
        .guest_name,
    ).toBeNull());
  it("Web Check-in request uses reservation UUID, without claiming unavailable response schema", () => {
    expect(detailSchema.parse({ resource: "reservations", id, checkin: true })).toEqual({
      resource: "reservations",
      id,
      checkin: true,
    });
    expect(detailSchema.safeParse({ resource: "owners", id, checkin: true }).success).toBe(false);
  });
  it("filter bounds and resource separation are enforced", () => {
    expect(filtersSchema.safeParse({ limit: 101 }).success).toBe(false);
    expect(
      querySchema.safeParse({ resource: "properties", filters: { property_id: propertyId } })
        .success,
    ).toBe(false);
    expect(filtersSchema.safeParse({ owner_id: "name" }).success).toBe(false);
  });
});
describe("Mapping and checkpoints — no business mutations", () => {
  const local = { localId: id, externalId: propertyId, code: "IMP-FIXTURE", updatedAt: null };
  it("matches only exact external UUID", () =>
    expect(previewMapping([local], [{ id: propertyId }], "2026-10-21T00:00:00Z")[0]?.state).toBe(
      "matched_uuid",
    ));
  it("local without correspondence remains unlinked", () =>
    expect(previewMapping([{ ...local, externalId: null }], [], null)[0]?.state).toBe(
      "local_unlinked",
    ));
  it("external without local counterpart proposes no automatic creation", () =>
    expect(previewMapping([], [{ id }], null)[0]?.state).toBe("external_unlinked"));
  it("multiple local IDs sharing external UUID are flagged", () =>
    expect(
      previewMapping([local, { ...local, localId: propertyId }], [{ id: propertyId }], null).every(
        (r) => r.state === "duplicate_external",
      ),
    ).toBe(true));
  it("never mutates local data, and absence is not deletion", () => {
    const input = Object.freeze([Object.freeze(local)]);
    const before = JSON.stringify(input);
    expect(previewMapping([...input], [], null)[0]?.state).toBe("external_not_returned");
    expect(JSON.stringify(input)).toBe(before);
  });
  it("incremental overlap uses beginning of completed round", () =>
    expect(nextIncrementalSince("2026-10-21T00:10:00Z")).toBe("2026-10-21T00:05:00.000Z"));
  it("no completed round means no checkpoint", () =>
    expect(nextIncrementalSince(null)).toBeUndefined());
});
