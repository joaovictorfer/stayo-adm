import type { OwnerRecord } from "../../types/admin";
import type { ImplementationProject } from "../../types/core";
import { isOperationallyActivated } from "../owner-portal-lifecycle";

type Candidate = Pick<
  ImplementationProject,
  "id" | "code" | "status" | "operationalStatus" | "ownerId" | "coreOwnerId" | "corePropertyId"
>;

// Orientação de tela. O servidor decide com a carteira integral e a revisão aprovada.
// Não incluir UUIDs do piloto, identidade de terceiros ou lista de aprovação no bundle.
export function calendarIssueBlocker(
  owner: Pick<OwnerRecord, "id" | "coreOwnerId" | "lifecycleStatus">,
  rows: readonly Candidate[] | undefined,
): string | null {
  if (!rows) return "Aguarde a confirmação das fichas. Se a consulta falhar, recarregue a página.";
  if (owner.lifecycleStatus !== "ativo" || !owner.coreOwnerId)
    return "Confirme o cadastro ativo e o vínculo oficial do proprietário.";
  const active = rows.filter(
    (p) =>
      (p.ownerId === owner.id || p.coreOwnerId === owner.coreOwnerId) &&
      (p.status === "ativo" || p.operationalStatus === "operacao"),
  );
  if (!active.length) return "Ainda não há imóvel em operação para este cadastro.";
  if (active.some((p) => p.ownerId !== owner.id))
    return "Há divergência entre a ficha e a titularidade oficial. Confira os vínculos antes de gerar o link.";
  if (active.some((p) => ["IMP-00007", "IMP-00015", "IMP-00023", "IMP-00024"].includes(p.code)))
    return "Vínculo em revisão. A emissão fica suspensa para toda a carteira.";
  if (
    active.some(
      (p) =>
        !isOperationallyActivated(p) ||
        p.operationalStatus !== "operacao" ||
        p.coreOwnerId !== owner.coreOwnerId ||
        rows.some((other) => other.id !== p.id && other.corePropertyId === p.corePropertyId),
    )
  )
    return "Confira a titularidade, o imóvel e os dois estados de cada ficha. Todas precisam estar ativas e em operação.";
  return null;
}
