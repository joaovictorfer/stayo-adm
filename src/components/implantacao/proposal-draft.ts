import type { commercialProposalsApi } from "../../lib/api/commercial-proposals";
import { currentPublishedProposal } from "../../lib/journey-states";
import { draftPricingIssue } from "../../lib/proposal-draft-pricing";
import type {
  CommercialProposalVersion,
  ProposalDraftInput,
} from "../../types/commercial-proposal";

export function draftSource(versions: readonly CommercialProposalVersion[]) {
  let draft: CommercialProposalVersion | null = null;
  for (const version of versions) {
    if (version.status === "draft" && (!draft || version.version > draft.version)) draft = version;
  }
  return draft ?? currentPublishedProposal(versions);
}

export function draftSourceKey(source: CommercialProposalVersion | null) {
  return source
    ? `${source.id}:${source.status}:${source.draftRevision}:${source.updatedAt}`
    : "empty";
}

export function canCloseDraft(dirty: boolean, saving: boolean, confirmDiscard: () => boolean) {
  return !saving && (!dirty || confirmDiscard());
}

export async function saveProposalDraft(
  api: Pick<typeof commercialProposalsApi, "list" | "saveDraft">,
  loadedKey: string | null,
  source: CommercialProposalVersion | null,
  input: Omit<ProposalDraftInput, "proposalId" | "expectedRevision">,
) {
  if (
    loadedKey !== draftSourceKey(source) ||
    (source && source.implementationId !== input.implementationId)
  ) {
    throw new Error("Conflito de edição");
  }
  const priceIssue = draftPricingIssue(input.items) ?? draftPricingIssue(input.itemOptions ?? []);
  if (priceIssue) throw new Error(priceIssue);
  const draft = source?.status === "draft" ? source : null;
  // Sem ID a RPC pode reaproveitar um rascunho aberto por outra sessão.
  // Com ID o banco já exige a revisão exata e rejeita versões publicadas.
  if (!draft) {
    const current = draftSource(await api.list(input.implementationId));
    if (draftSourceKey(current) !== loadedKey) throw new Error("Conflito de edição");
  }
  const saved = await api.saveDraft({
    ...input,
    proposalId: draft?.id ?? null,
    expectedRevision: draft?.draftRevision ?? null,
  });
  if (
    !saved.id ||
    saved.implementationId !== input.implementationId ||
    saved.status !== "draft" ||
    (draft && saved.id !== draft.id) ||
    (!draft && source && saved.id === source.id) ||
    saved.draftRevision !== (draft?.draftRevision ?? 0) + 1
  ) {
    throw new Error(
      "Não foi possível confirmar a gravação do rascunho. Recarregue antes de continuar",
    );
  }
  return saved;
}
