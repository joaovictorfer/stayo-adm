import { localISODate, parseCalendarDate } from "../local-date";
import { ownerSessionId } from "../owner-portal-eligibility";
import { complete, revision, type Db } from "./assignment-store.server";
import { isWithheld } from "./guide-scope";
import { guideCodes, type Official } from "./inventory.server";

// A autorização de leitura do calendário não é uma transferência de titularidade.
// Uma ficha existente ou um participante não podem ser substituídos por este fluxo.
export async function facts(db: Db, ids: string[]) {
  if (!ids.length) return { projects: [], parties: [] };
  const projects = complete(
    await db
      .from("implementation_projects")
      .select(
        "id,code,owner_id,core_owner_id,core_property_id,status,operational_status,updated_at",
        { count: "exact" },
      )
      .in("core_property_id", ids)
      .order("id"),
  );
  const parties = projects.length
    ? complete(
        await db
          .from("implementation_owners")
          .select("id,implementation_id,owner_id,role", { count: "exact" })
          .in(
            "implementation_id",
            projects.map((p) => p.id),
          )
          .order("id"),
      )
    : [];
  return { projects, parties };
}

export async function people(db: Db, ownerId?: string) {
  const q = db
    .from("owner_records")
    .select("id,name,lifecycle_status,core_owner_id,updated_at", { count: "exact" })
    .in("lifecycle_status", ["ativo", "prospect"]);
  const rows = complete(await (ownerId ? q.eq("id", ownerId) : q).order("id"));
  return Promise.all(
    rows.map(async (o) => ({
      id: ownerSessionId.parse(o.id),
      name: o.name.trim(),
      official: o.core_owner_id,
      updatedAt: o.updated_at,
      active: o.lifecycle_status === "ativo",
      version: await revision(
        "person",
        o.id,
        o.updated_at,
        o.core_owner_id,
        o.lifecycle_status,
        o.name,
      ),
    })),
  );
}

export type Person = Awaited<ReturnType<typeof people>>[number];
export async function policy(
  property: Official,
  local: Awaited<ReturnType<typeof facts>>,
  reverse: Set<string>,
) {
  const { ref, label } = guideCodes(property);
  const rows = local.projects.filter((p) => p.core_property_id === property.id);
  const p = rows[0];
  const parties = local.parties.filter((o) => o.implementation_id === p?.id);
  const participant = parties[0];
  const suggestedId = p?.owner_id ?? participant?.owner_id ?? null;
  const held = isWithheld({ id: p?.id ?? "", code: p?.code ?? "", core_property_id: property.id });
  let blocked: string | null = null;
  if (
    held ||
    ["RV-A206", "VE-D306", "RV-A106"].includes(label) ||
    ["IMV-00028", "IMV-00023", "IMV-00030"].includes(ref)
  )
    blocked = "Vínculo em revisão. Confira a identidade do imóvel antes de liberar o calendário.";
  else if (label === ref || rows.length > 1 || (p && !/^IMP-\d{5}$/.test(p.code)))
    blocked = "Confira o código do imóvel e a ficha no Admin.";
  else if (
    p &&
    (p.operational_status !== "operacao" ||
      ![
        "prospect",
        "proposta",
        "aguardando_aprovacao",
        "aprovado",
        "planejamento",
        "em_implantacao",
        "validacao",
        "pronto_para_operacao",
        "ativo",
      ].includes(p.status))
  )
    blocked = "Ficha fora de operação.";
  else if (
    parties.length > 1 ||
    (participant &&
      (participant.role !== "proprietario" || (p?.owner_id && p.owner_id !== participant.owner_id)))
  )
    blocked = "Confira os participantes e o titular na ficha do imóvel.";
  else if (property.owners.length || p?.core_owner_id || reverse.has(property.id))
    blocked = "Existe um vínculo no Guia. Valide a titularidade oficial pela ficha.";
  const version = await revision(
    "unit",
    property.id,
    ref,
    label,
    rows.map((x) => [
      x.id,
      x.code,
      x.owner_id,
      x.core_owner_id,
      x.status,
      x.operational_status,
      x.updated_at,
    ]),
    parties.map((x) => [x.id, x.owner_id, x.role]),
  );
  return { ref, label, code: p?.code ?? null, suggestedId, blocked, version };
}

export type Policy = Awaited<ReturnType<typeof policy>>;
export function allowed(p: Policy, person: Person) {
  return (
    !p.blocked &&
    !!person.name &&
    !person.official &&
    (!p.suggestedId || p.suggestedId === person.id)
  );
}

export function validPeriod(start: string, end: string | null, today = localISODate()) {
  return (
    !!parseCalendarDate(start) &&
    start <= today &&
    (end === null || (!!parseCalendarDate(end) && end >= today))
  );
}

export const identity = (p: Policy, person: Person) =>
  revision("confirmed", p.version, person.version);
