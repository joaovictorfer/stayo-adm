import type {
  CommercialProposalSnapshot,
  CommercialProposalVersion,
  ProposalItemOption,
} from "../types/commercial-proposal";
import { currentPublishedProposal } from "./journey-states";
import { formatBRL, roundCents } from "./money";
import { countsInDefinedTotal, resolvePricing } from "./proposal-pricing";

type Pricing = Pick<CommercialProposalSnapshot, "items" | "total">;
type Version = Pick<CommercialProposalVersion, "status" | "version" | "draftItemOptions"> & {
  snapshot: Pricing | null;
};

export function isImplementationFee(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 999999;
}

/** O total de cada serviço já é líquido. O preço de opcionais não compõe o item 15. */
function definedCharges(snapshot: Pricing | null, options?: readonly ProposalItemOption[]) {
  if (!snapshot || !Array.isArray(snapshot.items) || !isImplementationFee(snapshot.total))
    return null;
  // Versões antigas preservavam "optional" apenas nas opções congeladas da mesma versão.
  // Não sugerir uma cobrança se a opção e o serviço publicado divergirem.
  const included = options?.filter((option) => option.included);
  if (
    included?.some((option, index) => {
      const service = snapshot.items[index];
      return option.optional && (!service || resolvePricing(service) !== "optional");
    })
  )
    return null;
  const fixed = snapshot.items.filter(countsInDefinedTotal);
  if (!fixed.length || fixed.some((item) => !isImplementationFee(item.total))) return null;
  const net = roundCents(fixed.reduce((sum, item) => sum + item.total, 0));
  // A RPC antiga inclui serviços sem preço fixo no total geral.
  if (fixed.length === snapshot.items.length && net !== roundCents(snapshot.total)) return null;
  if (!isImplementationFee(net)) return null;
  const discount = roundCents(fixed.reduce((sum, item) => sum + item.discount, 0));
  return { net, discount };
}

export function implementationFeeFromSnapshot(
  snapshot: Pricing | null,
  options?: readonly ProposalItemOption[],
): number | null {
  return definedCharges(snapshot, options)?.net ?? null;
}

export type ContractImplementationTerms = { fee: number | null; source: string };

export function contractImplementationTerms(
  versions: readonly Version[],
): ContractImplementationTerms {
  const proposal = currentPublishedProposal(versions);
  if (!proposal) return { fee: null, source: "Sem proposta publicada para o item 15." };
  const status = proposal.status === "accepted" ? "aceita" : "publicada, aceite pendente";
  const source = `Proposta v${proposal.version} ${status}`;
  const charges = definedCharges(proposal.snapshot, proposal.draftItemOptions);
  if (!charges) return { fee: null, source: `${source} · Implantação a definir` };
  const { net, discount } = charges;
  const breakdown =
    discount > 0 && Number.isFinite(discount)
      ? `Bruto ${formatBRL(net + discount)} · Desconto ${formatBRL(discount)} · `
      : "";
  return { fee: net, source: `${source} · ${breakdown}Implantação líquida ${formatBRL(net)}` };
}
