import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../integrations/supabase/types";
import { localISODate } from "../local-date";
import { ownerSessionId } from "../owner-portal-eligibility";
import { listEnvelope, pageSchema } from "../stayo-central/contracts";
import { adminPropertySchema, adminOwnerSchema } from "../stayo-central/provider-contracts";
import { validateSyncPage } from "../stayo-central/sync-support";
import { confirmedGuideStay, projectGuideNights, type GuideRow } from "./guide-nights";
import { flagReviews } from "./guide-review.server";
import { isWithheld } from "./guide-scope";
import { connectGuide, rowsSchema } from "./guide.server";

type Db = SupabaseClient<Database>;
type Client = ReturnType<typeof connectGuide>;
const catalog = listEnvelope(
  adminPropertySchema.pick({ id: true, code: true, property_code: true, status: true }).extend({
    id: ownerSessionId,
    owners: z.array(
      adminPropertySchema.shape.owners.element.pick({ owner_id: true, status: true, role: true }),
    ),
  }),
);
const active = (status: string | null) => status === "ativo" || status === "active";
const imv = /^IMV-\d{5}$/;
const unit = /^[A-Z]{2,6}-[A-Z0-9]{1,8}$/;
function invalid(): never {
  throw Error("Conferência do Guia incompleta.");
}

// A varredura de todos os imóveis só existe nesta função interna, sem filtros
// de titular controláveis pelo navegador. O portal externo continua filtrado.
async function list<T extends { id: string | null }>(
  client: Client,
  path: "/admin/properties" | "/admin/reservations" | "/admin/owners",
  schema: z.ZodType<{ data: { items: T[]; page: z.infer<typeof pageSchema> } }>,
) {
  const results: T[] = [];
  const ids = new Set<string>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  for (let n = 0; n < 100; n++) {
    const response = await client.get(path, schema, {
      limit: "100",
      ...(path === "/admin/reservations" ? { include_blocks: "true" } : {}),
      ...(cursor ? { cursor } : {}),
    });
    if (!response.ok) invalid();
    const { data } = response.data;
    const valid = validateSyncPage(data, ids, cursors);
    results.push(...data.items);
    cursor = valid.cursor;
    if (!cursor) return results;
  }
  return invalid();
}

async function scope(db: Db, userId: string) {
  const { data: profile, error } = await db
    .from("admin_profiles")
    .select("id,role,active")
    .eq("id", userId)
    .maybeSingle();
  if (error) invalid();
  if (!profile?.active || profile.id !== userId || !["admin", "super_admin"].includes(profile.role))
    return null;
  const projects = await db
    .from("implementation_projects")
    .select(
      "id,code,owner_id,core_owner_id,core_property_id,operational_status,status,updated_at",
      { count: "exact" },
    )
    .not("core_property_id", "is", null)
    .order("id");
  if (projects.error || !projects.data || projects.count !== projects.data.length) invalid();
  return projects.data;
}

type Project = NonNullable<Awaited<ReturnType<typeof scope>>>[number];
export type Official = z.infer<typeof catalog>["data"]["items"][number];
function association(property: Official, matches: Project[]) {
  const p = matches[0];
  if (matches.length === 0) return "unlinked";
  if (
    !p ||
    matches.length !== 1 ||
    !ownerSessionId.safeParse(p.id).success ||
    !/^IMP-\d{5}$/.test(p.code) ||
    isWithheld(p) ||
    p.operational_status !== "operacao"
  )
    return "withheld";
  if (!p.owner_id) return "noOwner";
  if (!property.owners.some((o) => o.owner_id && active(o.status) && o.role === "proprietario"))
    return "noTitle";
  if (
    !p.core_owner_id ||
    !property.owners.some(
      (o) => o.owner_id === p.core_owner_id && active(o.status) && o.role === "proprietario",
    )
  )
    return "identity";
  if (p.status !== "ativo") return "inactive";
  // As permissões do titular só são verificadas no servidor do link, em dois sentidos.
  return "checkAccess";
}

// Verificação independente nos dois sentidos. A resposta de proprietários
// é reduzida a IDs no servidor, jamais repassada à tela de autorização.
export async function propertiesWithOwners(client: Client) {
  const entries = await list(
    client,
    "/admin/owners",
    listEnvelope(
      adminOwnerSchema.pick({ id: true }).extend({
        properties: z.array(z.object({ property_id: ownerSessionId })),
      }),
    ),
  );
  return new Set(entries.flatMap((o) => o.properties.map((p) => p.property_id)));
}

export async function activeCatalog(client: Client) {
  const properties = await list(client, "/admin/properties", catalog);
  if (!properties.length) invalid();
  return properties.filter((p) => active(p.status));
}

export function guideCodes(property: Official) {
  const codes = [property.code, property.property_code];
  const ref = codes.find((x) => x && imv.test(x));
  const label = codes.find((x) => x && unit.test(x) && !imv.test(x)) || ref;
  if (!ref || !label) invalid();
  return { ref, label };
}

function project(
  property: Official,
  projects: Project[],
  rows: GuideRow[],
  from: string,
  until: string,
  today: string,
  includeUnassigned: boolean,
) {
  const { ref, label } = guideCodes(property);
  const matches = projects.filter((p) => p.core_property_id === property.id);
  const reason = association(property, matches);
  const held = reason === "withheld" || reason === "unlinked";
  const base = { ref, label, reason, code: held ? null : matches[0]!.code } as const;
  const empty: ReturnType<typeof projectGuideNights> = {};
  try {
    const nights = projectGuideNights(rows, property.id, from, until, today);
    const current = rows.filter((r) => confirmedGuideStay(r, today) && r.checkout_date! > today);
    return {
      ...base,
      upcoming: current.filter((r) => !r.is_block).length,
      blocks: current.filter((r) => r.is_block).length,
      disputed: rows.filter((r) => r.review && r.checkout_date! > today).length,
      // A grade geral do Guia identifica a unidade por UUID oficial. Uma
      // ficha retida nunca acompanha essas noites e não recebe atribuição.
      guideStatus: held && !includeUnassigned ? ("review" as const) : ("ready" as const),
      nights: held && !includeUnassigned ? empty : nights,
    };
  } catch {
    return {
      ...base,
      upcoming: null,
      blocks: null,
      disputed: null,
      guideStatus: "unavailable" as const,
      nights: empty,
    };
  }
}

// Dados de conferência, sem autorização de carteira e sem persistência financeira.
// Identificadores, nomes e dados de terceiros são descartados no servidor.
export async function readGuideInventory(
  db: Db,
  userId: string,
  from: string,
  until: string,
  includeUnassigned = false,
) {
  const before = await scope(db, userId);
  if (!before) return { status: "denied" as const };
  const today = localISODate();
  const client = connectGuide();
  const properties = await list(client, "/admin/properties", catalog);
  if (!properties.length) invalid();
  const rows = await flagReviews(await list(client, "/admin/reservations", rowsSchema));
  const groups = new Map<string, GuideRow[]>();
  const catalogIds = new Set(properties.map((p) => p.id));
  let unmatched = 0;
  for (const row of rows) {
    if (!row.property_id || !catalogIds.has(row.property_id)) {
      if (confirmedGuideStay(row, today) && row.checkout_date! > today) unmatched++;
      continue;
    }
    const group = groups.get(row.property_id) ?? [];
    group.push(row);
    groups.set(row.property_id, group);
  }
  const current = properties.filter((p) => active(p.status));
  const items = current
    .map((p) => project(p, before, groups.get(p.id) ?? [], from, until, today, includeUnassigned))
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
  if (new Set(items.map((x) => x.ref)).size !== items.length) invalid();
  const after = await scope(db, userId);
  if (!after) return { status: "denied" as const };
  if (localISODate() !== today || JSON.stringify(before) !== JSON.stringify(after)) invalid();
  const absent = before.filter(
    (p) => p.core_property_id && !catalogIds.has(p.core_property_id),
  ).length;
  return {
    status: "ready" as const,
    items,
    today,
    checkedAt: new Date().toISOString(),
    from,
    until,
    unmatched,
    absent,
  };
}
