import type { ImplementationProject } from "@/types/core";
import { opportunityTitle } from "./opportunity-state";
import { propertyOperationalStatus, type PropertyOperationalStatus } from "./property-operation";

export type PortfolioFilter = PropertyOperationalStatus | "todos";
type View = "lista" | "cards" | "funil";
export type PortfolioSearch = { situacao?: PropertyOperationalStatus; modo?: View };

export function portfolioSearch(input: Record<string, unknown>): PortfolioSearch {
  const { situacao, modo } = input;
  const search: PortfolioSearch = {};
  if (situacao === "operacao" || situacao === "implantacao" || situacao === "nao_classificado")
    search.situacao = situacao;
  if (modo === "cards" || modo === "funil") search.modo = modo;
  return search;
}

const normalize = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .trim();

export function filterProperties(
  properties: ImplementationProject[],
  {
    operation,
    status,
    search,
    linked,
  }: {
    operation: PortfolioFilter;
    status: string;
    search: string;
    linked: boolean;
  },
) {
  const text = normalize(search);
  const digits = /^[\d+(). -]+$/.test(text) ? text.replace(/\D/g, "") : "";
  return properties.filter((item) => {
    if (operation !== "todos" && propertyOperationalStatus(item) !== operation) return false;
    if (status !== "all" && item.status !== status) return false;
    if (linked && !item.corePropertyId) return false;
    if (!text) return true;
    if (digits && item.ownerPhone?.replace(/\D/g, "").includes(digits)) return true;
    const details = normalize(
      [
        item.code,
        opportunityTitle(item),
        item.ownerName,
        item.condominiumName,
        item.tower,
        item.unit,
        item.city,
      ]
        .filter(Boolean)
        .join(" "),
    );
    return text.split(/\s+/).every((word) => details.includes(word));
  });
}
