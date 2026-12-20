import { z } from "zod";
import { localISODate, parseCalendarDate } from "../local-date";
import { ownerSessionId } from "../owner-portal-eligibility";
import { CENTRAL_BASE_URL, listEnvelope } from "../stayo-central/contracts";
import { createCentralHttp } from "../stayo-central/http.server";
import {
  adminOwnerSchema,
  adminPropertySchema,
  adminReservationSchema,
  providerEnvelope,
} from "../stayo-central/provider-contracts";
import { mapSyncPool, validateSyncPage } from "../stayo-central/sync-support";
import { projectGuideNights, type GuideNight, type GuideRow } from "./guide-nights";
import { flagReviews } from "./guide-review.server";
import { calendarScope, type CalendarTarget } from "./portfolio.server";

type Db = Parameters<typeof calendarScope>[0];
type Guide = ReturnType<typeof createCentralHttp>;
type Result = {
  ref: string;
  guideStatus: "review" | "ready" | "unavailable";
  nights: Record<string, GuideNight>;
};

// Somente GETs na origem já configurada. O segredo e as colunas administrativas
// ficam no servidor. Uma falha de transporte não significa que o imóvel está livre.
export function connectGuide() {
  return createCentralHttp({
    token: process.env["STAYO_API_TOKEN"] || "",
    baseUrl: process.env["STAYO_API_URL"] || CENTRAL_BASE_URL,
    timeoutMs: 4500,
  });
}

const propertySchema = providerEnvelope(
  adminPropertySchema
    .pick({
      id: true,
      status: true,
      code: true,
      property_code: true,
    })
    .extend({
      owners: z.array(
        adminPropertySchema.shape.owners.element.pick({ owner_id: true, status: true, role: true }),
      ),
    }),
);
const ownerSchema = providerEnvelope(
  adminOwnerSchema.pick({ id: true, is_active: true }).extend({
    properties: z.array(
      adminOwnerSchema.shape.properties.element.pick({
        property_id: true,
        role: true,
        status: true,
        start_date: true,
        end_date: true,
      }),
    ),
  }),
);
export const rowsSchema = listEnvelope(
  adminReservationSchema
    .pick({
      id: true,
      property_id: true,
      checkin_date: true,
      checkout_date: true,
      is_block: true,
      block_purpose: true,
      channel: true,
      source_channel: true,
      status: true,
      cancelled_at: true,
    })
    .partial({ block_purpose: true }),
);

function invalid(): never {
  throw Error("Falha na leitura do Guia.");
}
const active = (status: string | null) => status === "ativo" || status === "active";

export async function officialProperty(http: Guide, id: string) {
  if (!ownerSessionId.safeParse(id).success) invalid();
  const response = await http.get("/admin/properties/" + id, propertySchema);
  if (!response.ok || response.data.data.id !== id) invalid();
  const row = response.data.data;
  if (!active(row.status)) invalid();
  return { ...row, id };
}

async function property(http: Guide, id: string) {
  const row = await officialProperty(http, id);
  const code = [row.property_code, row.code].find(
    (c) => c && /^(?:[A-Z]{2,6}-[A-Z0-9]{1,8}|IMV-\d{5})$/.test(c),
  );
  if (!active(row.status) || !code) invalid();
  return { code, owners: row.owners };
}

async function owner(http: Guide, id: string) {
  if (!ownerSessionId.safeParse(id).success) invalid();
  const response = await http.get("/admin/owners/" + id, ownerSchema);
  if (!response.ok || response.data.data.id !== id) invalid();
  return response.data.data;
}

function entitlement(
  person: Awaited<ReturnType<typeof owner>>,
  p: Awaited<ReturnType<typeof property>>,
  target: CalendarTarget,
  today: string,
) {
  if (person.id !== target.subject || !person.is_active) return null;
  const fromOwner = person.properties.filter(
    (l) => l.property_id === target.propertyId && active(l.status),
  );
  const fromProperty = p.owners.filter((l) => l.owner_id === target.subject && active(l.status));
  const link = fromOwner[0];
  if (
    fromOwner.length !== 1 ||
    fromProperty.length !== 1 ||
    !link ||
    link.role !== "proprietario" ||
    link.role !== fromProperty[0]?.role ||
    !link.start_date ||
    !parseCalendarDate(link.start_date) ||
    link.start_date > today ||
    (link.end_date !== null && (!parseCalendarDate(link.end_date) || link.end_date < today))
  )
    return null;
  return { start: link.start_date, end: link.end_date };
}

// Atalho administrativo para vínculos oficiais anteriores à autorização de
// calendário. Nunca precisa consultar reservas, demonstrativos ou hóspedes.
export async function confirmsGuideTarget(target: CalendarTarget) {
  const today = localISODate();
  const http = connectGuide();
  const [person, unit] = await Promise.all([
    owner(http, target.subject),
    property(http, target.propertyId),
  ]);
  return today === localISODate() && !!entitlement(person, unit, target, today);
}

export async function reservations(http: Guide, propertyId: string, subject?: string) {
  const rows: GuideRow[] = [];
  const ids = new Set<string>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  // Os filtros checkin_from/to não são filtros de sobreposição. A estadia
  // pode começar no mês anterior e um conflito pode terminar no seguinte.
  for (let page = 0; page < 20; page++) {
    const result = await http.get("/admin/reservations", rowsSchema, {
      limit: "100",
      property_id: propertyId,
      include_blocks: "true",
      ...(subject ? { owner_id: subject } : {}),
      ...(cursor ? { cursor } : {}),
    });
    if (!result.ok) invalid();
    const data = result.data.data;
    const validated = validateSyncPage(data, ids, cursors);
    if (data.items.some((row) => row.property_id !== propertyId)) invalid();
    rows.push(...data.items);
    cursor = validated.cursor;
    if (!cursor) return flagReviews(rows);
  }
  return invalid();
}

// Consulta interna. A função administrativa verifica papel e RLS nos dois
// lados da requisição. Nunca chamada pelo endpoint do portador do link.
export async function readAdminGuide(propertyId: string, from: string, until: string) {
  const http = connectGuide();
  const { code } = await property(http, propertyId);
  const rows = await reservations(http, propertyId);
  return { code, nights: projectGuideNights(rows, propertyId, from, until, localISODate()) };
}

export async function readDirectGuide(
  db: Db,
  link: { ownerId: string; generation: string },
  from: string,
  until: string,
): Promise<Result[]> {
  const scope = () => calendarScope(db, link.ownerId, link.generation);
  const initial = await scope();
  const review = (ref: string): Result => ({ ref, guideStatus: "review", nights: {} });
  if (!initial.targets.length) return initial.refs.map(review);
  const today = localISODate();
  const http = connectGuide();
  const subject = initial.targets[0]!.subject;
  if (initial.targets.some((t) => t.subject !== subject)) invalid();
  const person = await owner(http, subject);
  const staged = await mapSyncPool(initial.targets, async (t) => {
    try {
      const prior = await property(http, t.propertyId);
      const right = entitlement(person, prior, t, today);
      if (!right) return { target: t, result: review(t.ref) };
      const rows = await reservations(http, t.propertyId, subject);
      const nights = projectGuideNights(rows, t.propertyId, from, until, today, right);
      return { target: t, right, nights, code: prior.code };
    } catch {
      return { target: t, result: { ref: t.ref, guideStatus: "unavailable" as const, nights: {} } };
    }
  });
  // Não misturar direitos de duas versões, nem manter uma leitura em curso
  // depois de uma reatribuição, suspensão ou perda de vigência.
  const rechecked = staged.some((s) => s.right) ? await owner(http, subject) : null;
  const results = await mapSyncPool(staged, async (s): Promise<Result> => {
    const t = s.target;
    if (s.result) return s.result;
    if (!rechecked || !s.right || !s.nights) return review(t.ref);
    try {
      const latest = await property(http, t.propertyId);
      const right = entitlement(rechecked, latest, t, today);
      if (
        !right ||
        latest.code !== s.code ||
        right.start !== s.right.start ||
        right.end !== s.right.end
      )
        return review(t.ref);
      return { ref: t.ref, guideStatus: "ready", nights: s.nights };
    } catch {
      return { ref: t.ref, guideStatus: "unavailable", nights: {} };
    }
  });
  const current = await scope();
  if (today !== localISODate() || JSON.stringify(initial) !== JSON.stringify(current)) invalid();
  return current.refs.map((ref) => results.find((r) => r.ref === ref) ?? review(ref));
}
