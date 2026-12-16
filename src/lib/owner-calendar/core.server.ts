import { z } from "zod";
import { addDaysISO, localISODate, parseCalendarDate } from "../local-date";
import { CENTRAL_BASE_URL } from "../stayo-central/contracts";
import type { Night, Property } from "../../components/portal/portfolio/calendar";
import { digest, hash, PortalFailure, type Settings, uuid } from "./security.server";

const day = z.string().refine((d) => parseCalendarDate(d) !== null);
const instant = z.string().datetime({ offset: true });
const right = z
  .object({
    property_id: uuid,
    link_id: uuid,
    label: z.string().min(1).max(120),
    role: z.enum(["owner", "co_owner"]),
    valid_from: day,
    valid_until: day.nullable(),
    calendar_allowed: z.literal(true),
    finance_review_allowed: z.literal(false),
    rights_revision: digest,
  })
  .strict();
type Right = z.infer<typeof right>;
const meta = z
  .object({
    request_id: uuid,
    api_version: z.literal("v1"),
    complete: z.boolean(),
    next_cursor: z.string().min(1).max(4096).nullable(),
  })
  .strict();
const portfolioResponse = z
  .object({
    data: z
      .object({ owner_id: uuid, access_revision: digest, properties: z.array(right).max(50) })
      .strict(),
    meta,
  })
  .strict();
const nightsResponse = z
  .object({
    data: z
      .object({
        from: day,
        until: day,
        timezone: z.literal("America/Sao_Paulo"),
        access_revision: digest,
        properties: z
          .array(
            z
              .object({
                property_id: uuid,
                calendar_revision: digest,
                coverage: z.enum(["complete", "partial", "stale", "unavailable"]),
                last_reliable_at: instant.nullable(),
                valid_through: instant.nullable(),
                nights: z
                  .array(
                    z
                      .object({
                        date: day,
                        state: z.enum([
                          "occupied",
                          "blocked",
                          "owner_use",
                          "maintenance",
                          "renovation",
                          "free",
                          "unknown",
                        ]),
                        quality: z.enum([
                          "verified",
                          "partial",
                          "stale",
                          "conflict",
                          "unavailable",
                        ]),
                        arrival: z.boolean().nullable(),
                        departure: z.boolean().nullable(),
                      })
                      .strict(),
                  )
                  .max(93),
              })
              .strict(),
          )
          .max(20),
      })
      .strict(),
    meta: meta.extend({ as_of: instant }),
  })
  .strict();

export function validWindow(from: string, until: string) {
  return (
    !!parseCalendarDate(from) &&
    !!parseCalendarDate(until) &&
    from < until &&
    (Date.parse(until) - Date.parse(from)) / 86400000 <= 93
  );
}
export type Portfolio = { revision: string; rights: Right[]; ids: string[] };
export function coreReader(
  config: Settings,
  subject: string,
  signal: AbortSignal,
  fetcher = fetch,
) {
  uuid.parse(subject);
  async function get(path: "portfolio" | "calendar", params: URLSearchParams, revision?: string) {
    const id = crypto.randomUUID();
    const url = new URL(CENTRAL_BASE_URL + "/owner-portal/" + path);
    url.search = params.toString();
    const response = await fetcher(url, {
      method: "GET",
      redirect: "error",
      cache: "no-store",
      signal,
      credentials: "omit",
      headers: {
        Authorization: "Bearer " + config.credential,
        Accept: "application/json",
        "X-Owner-Subject": subject,
        "X-Request-Id": id,
        ...(revision ? { "If-Match": '"' + revision + '"' } : {}),
      },
    });
    if (response.status === 412) throw new PortalFailure(412);
    if (response.status !== 200) throw new PortalFailure();
    const body: unknown = await response.json();
    if ((body as { meta?: { request_id?: unknown } })?.meta?.request_id !== id)
      throw new PortalFailure();
    return body;
  }
  async function portfolio(): Promise<Portfolio> {
    const rights: Right[] = [];
    const seen = new Set<string>();
    let revision: string | undefined;
    let cursor: string | null = null;
    const today = localISODate();
    do {
      const params = new URLSearchParams();
      if (cursor) params.set("cursor", cursor);
      const page = portfolioResponse.parse(await get("portfolio", params, revision));
      if (
        page.data.owner_id !== subject ||
        page.meta.complete !== (page.meta.next_cursor === null) ||
        (revision && revision !== page.data.access_revision)
      )
        throw new PortalFailure();
      revision = page.data.access_revision;
      cursor = page.meta.next_cursor;
      if (cursor && (seen.has(cursor) || !page.data.properties.length || seen.size >= 20))
        throw new PortalFailure();
      if (cursor) seen.add(cursor);
      rights.push(...page.data.properties);
    } while (cursor);
    const ids = rights.map((r) => r.property_id);
    if (
      new Set(ids).size !== ids.length ||
      new Set(rights.map((r) => r.link_id)).size !== rights.length ||
      rights.some((r) => r.valid_from > today || (r.valid_until && today > r.valid_until))
    )
      throw new PortalFailure();
    if (!rights.length) return { revision, rights, ids };
    const review = config.reviewed[subject];
    if (
      !review ||
      review.revision !== revision ||
      Object.keys(review.labels).length !== ids.length ||
      ids.some((id) => !Object.hasOwn(review.labels, id))
    )
      throw new PortalFailure(409);
    return { revision, rights, ids };
  }
  async function calendar(
    book: Portfolio,
    session: string,
    from: string,
    until: string,
    refs: string[],
  ) {
    if (!validWindow(from, until) || new Set(refs).size !== refs.length || refs.length > 20)
      throw new PortalFailure(400);
    const mapped = await Promise.all(
      book.rights.map(async (r) => ({
        right: r,
        ref: await hash("owner-property:v1", session + ":" + r.property_id),
      })),
    );
    const selection = refs.length ? mapped.filter((m) => refs.includes(m.ref)) : mapped;
    if (refs.length && selection.length !== refs.length) throw new PortalFailure(404);
    const result: Property[] = [];
    for (let i = 0; i < selection.length; i += 20) {
      const batch = selection.slice(i, i + 20);
      const params = new URLSearchParams({ from, until });
      for (const m of batch) params.append("property_id", m.right.property_id);
      const { data, meta } = nightsResponse.parse(await get("calendar", params, book.revision));
      if (
        !meta.complete ||
        meta.next_cursor !== null ||
        data.access_revision !== book.revision ||
        data.from !== from ||
        data.until !== until ||
        data.properties.length !== batch.length
      )
        throw new PortalFailure();
      const now = Date.now();
      if (Math.abs(Date.parse(meta.as_of) - now) > 60_000) throw new PortalFailure();
      for (const { right: r, ref } of batch) {
        const row = data.properties.find((p) => p.property_id === r.property_id);
        if (!row || row.nights.length !== (Date.parse(until) - Date.parse(from)) / 86400000)
          throw new PortalFailure();
        const nights: Property["nights"] = {};
        const fresh =
          row.last_reliable_at &&
          row.valid_through &&
          Date.parse(row.last_reliable_at) <= now &&
          Date.parse(row.valid_through) > now &&
          row.coverage !== "stale" &&
          row.coverage !== "unavailable";
        row.nights.forEach((n, j) => {
          if (n.date !== addDaysISO(from, j)) throw new PortalFailure();
          const hidden: Night = {
            state: "unknown",
            quality: "unavailable",
            arrival: null,
            departure: null,
          };
          const authorized = n.date >= r.valid_from && (!r.valid_until || n.date <= r.valid_until);
          const verified =
            fresh &&
            n.quality === "verified" &&
            n.state !== "unknown" &&
            !(n.state === "free" && n.arrival !== false);
          nights[n.date] = !authorized
            ? hidden
            : verified
              ? {
                  state: n.state,
                  quality: n.quality,
                  arrival: n.arrival,
                  continues:
                    n.state === "occupied" &&
                    n.arrival === false &&
                    n.departure === false &&
                    n.date > r.valid_from,
                  departure: n.date === r.valid_from ? null : n.departure,
                }
              : {
                  ...hidden,
                  state: n.state === "free" ? "unknown" : n.state,
                  quality: n.quality === "verified" ? "stale" : n.quality,
                };
        });
        result.push({
          ref,
          label: config.reviewed[subject]!.labels[r.property_id]!,
          nights,
          lastReliableAt: row.last_reliable_at,
          validThrough: fresh ? row.valid_through : null,
        });
      }
    }
    return result;
  }
  return { portfolio, calendar };
}
