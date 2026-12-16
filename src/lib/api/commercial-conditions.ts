import { hashKey } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import type { CommercialProposalVersion } from "@/types/commercial-proposal";
import { conditionsComplete } from "../commercial-standard";
import { implementationFeeFromSnapshot } from "../contract-implementation-fee";
import { currentPublishedProposal } from "../journey-states";
import { roundCents } from "../money";
import { resolvePricing } from "../proposal-pricing";
import { draftPricingIssue } from "../proposal-draft-pricing";
import { commercialProposalsApi } from "./commercial-proposals";

export type Conditions = Tables<"implementation_contract_conditions">;
export type ConditionsPatch = Partial<Omit<Conditions, "implementation_id" | "updated_at">>;

export const conditionsQuery = (implementationId: string) => ({
  queryKey: ["implementation-contract-conditions", implementationId, "commercial-view"],
  queryFn: async () => {
    const { data, error } = await supabase
      .from("implementation_contract_conditions")
      .select("*")
      .eq("implementation_id", implementationId)
      .maybeSingle();
    if (error) throw error;
    return data;
  },
  retry: 1,
});

export class CommercialConflict extends Error {
  constructor() {
    super("Os dados comerciais mudaram. Reabra a edição e confira a versão atual.");
  }
}

/** Uma ficha vazia só admite inclusão. Nunca sobrescrever uma ficha criada depois da leitura. */
export async function saveCommercialDraft(
  implementationId: string,
  original: Conditions | null,
  patch: ConditionsPatch,
) {
  if (original && original.implementation_id !== implementationId) throw new CommercialConflict();
  if (!Object.keys(patch).length) return original;
  const table = supabase.from("implementation_contract_conditions");
  const write = original
    ? table
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq("implementation_id", implementationId)
        .eq("updated_at", original.updated_at)
    : table.insert({ ...patch, implementation_id: implementationId });
  const { data, error } = await write.select("*").maybeSingle();
  if (error?.code === "23505" || (!error && !data)) throw new CommercialConflict();
  if (error) throw error;
  return data;
}

function itemsReady(proposal: CommercialProposalVersion) {
  const { items, total, draftItemOptions } = proposal;
  if (!items.length || !Number.isFinite(total) || total < 0) return false;
  const included = draftItemOptions?.filter((option) => option.included);
  if (draftItemOptions?.length && included?.length !== items.length) return false;
  for (const [index, item] of items.entries()) {
    const option = included?.[index];
    if (
      !item.description?.trim() ||
      ![item.quantity, item.unitValue, item.discount, item.total].every(
        (n) => Number.isFinite(n) && n >= 0,
      ) ||
      !item.quantity ||
      roundCents(Math.max(0, item.quantity * item.unitValue - item.discount)) !==
        roundCents(item.total)
    )
      return false;
    if (
      option &&
      (option.description !== item.description ||
        resolvePricing(option) !== resolvePricing(item) ||
        roundCents(Math.max(0, option.quantity * option.unitValue - option.discount)) !==
          roundCents(item.total))
    )
      return false;
  }
  return roundCents(items.reduce((sum, item) => sum + item.total, 0)) === roundCents(total);
}

/** A 0080 usa o rascunho inteiro, ou copia os itens da última versão. Não admitir o item automático. */
export function commercialPreview(
  implementationId: string,
  conditions: Conditions | null,
  versions: CommercialProposalVersion[],
) {
  const sorted = [...versions].sort((a, b) => b.version - a.version);
  const published = currentPublishedProposal(sorted);
  const draft = sorted.find((v) => v.status === "draft");
  const base = sorted.find((v) => v.status !== "draft");
  const source = draft ?? published;
  const version = draft?.version ?? (sorted[0]?.version ?? 0) + 1;
  const partnershipObject = draft
    ? draft.draftPartnershipObject
    : (published?.draftPartnershipObject ?? published?.snapshot?.partnershipObject);
  const fee = implementationFeeFromSnapshot(source, source?.draftItemOptions);
  let issue = "";
  if (
    (conditions && conditions.implementation_id !== implementationId) ||
    sorted.some((v) => v.implementationId !== implementationId) ||
    base?.id !== published?.id ||
    (draft && base && draft.version <= base.version)
  ) {
    issue = "Confira o histórico. A versão de origem está inconsistente.";
  } else if (!conditionsComplete(conditions)) {
    issue = "Complete os valores e a vigência para publicar.";
  } else if (!source || !itemsReady(source) || fee == null) {
    issue = "Revise os itens da implantação e confirme o valor definido no rascunho.";
  } else {
    issue =
      draftPricingIssue(
        source.draftItemOptions?.length
          ? source.draftItemOptions.filter((i) => i.included)
          : source.items,
      ) ?? "";
  }
  return {
    implementationId,
    conditions,
    published,
    source,
    partnershipObject,
    fee,
    version,
    issue,
  };
}

/** Mesmo escopo publicado pela 0034. Carregar só ao revisar e ao confirmar. */
export async function publicationDetails(implementationId: string) {
  const [project, terms, blocks, linen] = await Promise.all([
    supabase
      .from("implementation_projects")
      .select("code,nickname")
      .eq("id", implementationId)
      .single(),
    supabase
      .from("commercial_terms")
      .select("label,charge_type,value,optional,display_order,notes", { count: "exact" })
      .eq("implementation_id", implementationId)
      .order("display_order")
      .order("label"),
    supabase
      .from("proposal_content_blocks")
      .select("title,body,display_order", { count: "exact" })
      .eq("implementation_id", implementationId)
      .eq("visibility", "proposta")
      .order("display_order")
      .order("created_at"),
    supabase
      .from("implementation_supply_items")
      .select("name,required_qty,existing_qty,unit_cost", { count: "exact" })
      .eq("implementation_id", implementationId)
      .eq("module", "enxoval")
      .neq("status", "nao_aplicavel")
      .order("display_order")
      .order("name"),
  ]);
  if (project.error) throw project.error;
  if (terms.error || blocks.error || linen.error) throw terms.error ?? blocks.error ?? linen.error;
  if (
    !project.data ||
    terms.data.length !== terms.count ||
    blocks.data.length !== blocks.count ||
    linen.data.length !== linen.count
  )
    throw new Error("Dados incompletos para conferência.");
  return {
    project: project.data,
    terms: terms.data,
    blocks: blocks.data,
    linen: linen.data
      .filter((i) => i.required_qty > i.existing_qty)
      .map((i) => ({
        name: i.name,
        qty: i.required_qty - i.existing_qty,
        unitCost: i.unit_cost,
      })),
  };
}

export type PublicationDetails = Awaited<ReturnType<typeof publicationDetails>>;

export type CommercialReview = ReturnType<typeof commercialPreview> & { commandId: string };

/** A RPC não recebe expectedRevision. Reler a ficha e as versões antes de enviar o comando confirmado. */
export async function publishReviewedConditions(
  review: CommercialReview,
  details: PublicationDetails,
) {
  if (review.issue || !review.source || !review.conditions) throw new CommercialConflict();
  const { implementationId, commandId, ...expected } = review;
  const [conditions, versions, latestDetails] = await Promise.all([
    conditionsQuery(implementationId).queryFn(),
    commercialProposalsApi.list(implementationId),
    publicationDetails(implementationId),
  ]);
  const current = commercialPreview(implementationId, conditions, versions);
  if (hashKey([current, latestDetails]) !== hashKey([{ implementationId, ...expected }, details]))
    throw new CommercialConflict();

  const { data, error } = await supabase.rpc("admin_publish_conditions", {
    p_data: { implementationId, commandId },
  });
  if (error) throw error;
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    data["version"] !== review.version ||
    typeof data["proposalId"] !== "string" ||
    !data["proposalId"].trim() ||
    (review.source.status === "draft" && data["proposalId"] !== review.source.id) ||
    (data["replayed"] !== true && typeof data["requiresConfirmation"] !== "boolean")
  ) {
    throw new CommercialConflict();
  }
  return {
    version: data["version"],
    requiresConfirmation: data["requiresConfirmation"],
    replayed: data["replayed"] === true,
  };
}
