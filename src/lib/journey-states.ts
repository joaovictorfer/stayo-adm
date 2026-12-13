import type { ImplementationStatus } from "../types/core";
import type { CommercialProposalStatus } from "../types/commercial-proposal";
import { statusLabels } from "./implementation-status";

/**
 * Três estados independentes: proposta, contrato e implantação.
 * Um nunca é inferido do outro (proposta publicada ≠ contrato enviado).
 */

export type ProposalStage =
  "nenhuma" | "rascunho" | "publicada" | "aceita" | "carregando" | "indisponivel";

export type ProposalMetadata = {
  version: number;
  status: CommercialProposalStatus;
  snapshot?: unknown;
};

/**
 * A versão liberada mais alta é a vigente, mesmo com um aceite anterior.
 * Consultas só de metadados devem excluir publicações sem snapshot na origem.
 */
export function currentPublishedProposal<T extends ProposalMetadata>(
  versions: readonly T[],
): T | null {
  let current: T | null = null;
  for (const candidate of versions) {
    if (candidate.status !== "published" && candidate.status !== "accepted") continue;
    if (candidate.snapshot === null) continue;
    if (!current || candidate.version > current.version) current = candidate;
  }
  return current;
}

export function currentJourneyProposal<T extends ProposalMetadata>(
  versions: readonly T[],
): T | null {
  const published = currentPublishedProposal(versions);
  if (published) return published;
  let draft: T | null = null;
  for (const candidate of versions) {
    if (candidate.status === "draft" && (!draft || candidate.version > draft.version))
      draft = candidate;
  }
  return draft;
}

export function proposalStage(
  versions: readonly ProposalMetadata[],
  queryState: "success" | "pending" | "error" = "success",
): ProposalStage {
  if (queryState === "error") return "indisponivel";
  if (queryState === "pending") return "carregando";
  const status = currentJourneyProposal(versions)?.status;
  if (status === "accepted") return "aceita";
  if (status === "published") return "publicada";
  if (status === "draft") return "rascunho";
  return "nenhuma";
}

export const proposalStageLabel: Record<ProposalStage, string> = {
  nenhuma: "Proposta não criada",
  rascunho: "Proposta em rascunho",
  publicada: "Proposta publicada",
  aceita: "Proposta aceita",
  carregando: "Consultando proposta…",
  indisponivel: "Proposta indisponível",
};

/**
 * Não existe registro de contrato (minuta, envio ou assinatura) no sistema.
 * Condições comerciais registradas não são um contrato gerado.
 */
export type ContractStage = "nao_gerado";
export const contractStageLabel: Record<ContractStage, string> = { nao_gerado: "Não gerado" };
export const currentContractStage = (): ContractStage => "nao_gerado";

const COMMERCIAL: ImplementationStatus[] = ["prospect", "proposta", "aguardando_aprovacao"];

/**
 * Rótulo único usado na lista, no cabeçalho e no cadastro guiado.
 * Na fase comercial, reflete o cadastro e a proposta reais; depois disso,
 * a etapa da implantação gravada no banco.
 */
export function journeyLabel(input: {
  status: ImplementationStatus;
  isDraft: boolean;
  proposal: ProposalStage;
}): string {
  if (!COMMERCIAL.includes(input.status)) return statusLabels[input.status];
  if (input.isDraft) return "Rascunho";
  if (input.proposal !== "nenhuma") return proposalStageLabel[input.proposal];
  return statusLabels[input.status];
}

export function isDraftOrigin(
  origin: string | null | undefined,
  completedAt: string | null | undefined,
) {
  return /^admin_(draft|opportunity):/.test(origin ?? "") && !completedAt;
}
