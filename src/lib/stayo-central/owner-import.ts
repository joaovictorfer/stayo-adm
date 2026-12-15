import { z } from "zod";
import { parseCalendarDate } from "../local-date";
import { referenceSchema } from "./contracts";
import { adminOwnerSchema } from "./provider-contracts";

// Leia apenas a projeção necessária. Não leve documentos ou outras relações ao cliente.
const officialId = referenceSchema.shape.id.toLowerCase();
const linkSchema = adminOwnerSchema.shape.properties.element
  .pick({
    status: true,
    role: true,
    start_date: true,
    end_date: true,
  })
  .extend({ property_id: officialId });
const candidateSchema = adminOwnerSchema
  .pick({
    full_name: true,
    email: true,
    phone: true,
    whatsapp: true,
  })
  .partial()
  .extend({
    id: officialId,
    is_active: adminOwnerSchema.shape.is_active,
    properties: z.array(linkSchema),
  });
type Candidate = z.infer<typeof candidateSchema>;
type Link = z.infer<typeof linkSchema>;
export type OwnerReview = { id: string; code: string; reason: string };

export function readOwnerCandidates(rows: unknown[]) {
  const result = z.array(candidateSchema).safeParse(rows);
  if (!result.success || new Set(result.data.map((o) => o.id)).size !== result.data.length)
    throw new Error(
      "A lista de proprietários está incompleta ou repetida. Confira o cadastro no APP.",
    );
  return result.data;
}

function linkStatus(owner: Candidate, link: Link, today: string) {
  const { start_date: start, end_date: end } = link;
  if (owner.is_active === false) return "ignored";
  const status = link.status?.trim().toLowerCase();
  if (status === "inactive" || status === "inativo" || status === "encerrado" || status === "ended")
    return "ignored";
  if (
    !start ||
    !parseCalendarDate(start) ||
    (end !== null && !parseCalendarDate(end)) ||
    (end && end < start)
  )
    return "unknown";
  if (today < start || (end && today > end)) return "ignored";
  if (!owner.is_active || (status !== "active" && status !== "ativo")) return "unknown";
  switch (link.role?.trim().toLowerCase()) {
    case "titular":
    case "owner":
    case "proprietario":
      return "titular";
    case "coproprietario":
    case "representante":
    case "co_owner":
      return "unknown";
    default:
      return "unknown";
  }
}

export function selectCurrentOwner(
  project: { core_property_id: string | null; core_owner_id: string | null },
  owners: readonly Candidate[],
  today: string,
) {
  if (!project.core_property_id || !parseCalendarDate(today))
    return { reason: "Confira o imóvel e a data de referência." };
  let current: Candidate | null = null;
  for (const owner of owners) {
    for (const link of owner.properties) {
      if (link.property_id !== project.core_property_id) continue;
      const state = linkStatus(owner, link, today);
      if (state === "ignored") continue;
      if (state === "unknown") return { reason: "Confira o papel e a vigência no APP." };
      if (current) return { reason: "Há mais de um vínculo de titular vigente." };
      current = owner;
    }
  }
  if (!current) return { reason: "Nenhum titular vigente confirmado no APP." };
  if (project.core_owner_id && current.id !== project.core_owner_id)
    return { reason: "A ficha indica outro titular do APP." };
  return { owner: current };
}

type LocalOwner = { id: string; core_owner_id: string | null; lifecycle_status: string };
type LocalProject = {
  owner_id: string | null;
  implementation_owners: { owner_id: string; role: string }[];
};

/** O UUID externo é a única chave de correspondência. Nunca vincular um prospect por semelhança. */
export function resolveLocalOwner(
  project: LocalProject,
  externalId: string,
  records: readonly LocalOwner[],
) {
  const matches = records.filter((r) => r.core_owner_id === externalId);
  const current = matches[0];
  if (matches.length > 1 || (current && !["prospect", "ativo"].includes(current.lifecycle_status)))
    return { reason: "Confira cadastros duplicados ou arquivados no Admin." };
  if (project.owner_id && project.owner_id !== current?.id)
    return { reason: "Confirme o vínculo do proprietário já cadastrado no Admin." };
  const parties = project.implementation_owners;
  if (!Array.isArray(parties))
    return { reason: "Não foi possível conferir as partes desta implantação." };
  if (
    parties.length &&
    (parties.length !== 1 ||
      parties[0]?.owner_id !== current?.id ||
      parties[0]?.role !== "proprietario")
  )
    return { reason: "Confira as partes e o titular desta implantação." };
  return { id: current?.id ?? null };
}
