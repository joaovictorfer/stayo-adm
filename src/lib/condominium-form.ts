import type { AdminCondominium, AdminCondominiumInput } from "@/types/admin";

export type CondominiumFormValues = {
  name: string;
  postalCode: string;
  address: string;
  neighborhood: string;
  city: string;
  state: string;
  hasConcierge: boolean;
  conciergePhone: string;
};

export const emptyCondominiumForm: CondominiumFormValues = {
  name: "",
  postalCode: "",
  address: "",
  neighborhood: "",
  city: "",
  state: "RS",
  hasConcierge: false,
  conciergePhone: "",
};

export function formFromCondominium(c: AdminCondominium): CondominiumFormValues {
  return {
    name: c.name,
    postalCode: c.postalCode ?? "",
    address: c.address ?? "",
    neighborhood: c.neighborhood ?? "",
    city: c.city ?? "",
    state: c.state ?? "",
    hasConcierge: c.hasConcierge,
    conciergePhone: c.conciergePhone ?? "",
  };
}

export function inputFromForm(v: CondominiumFormValues): AdminCondominiumInput {
  return {
    name: v.name,
    postalCode: v.postalCode,
    address: v.address,
    neighborhood: v.neighborhood,
    city: v.city,
    state: v.state.toUpperCase(),
    hasConcierge: v.hasConcierge,
    conciergePhone: v.hasConcierge ? v.conciergePhone : null,
  };
}

export function maskCep(v: string) {
  const d = v.replace(/\D/g, "").slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

export function normalizeCondominiumText(value: string | null | undefined) {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("pt-BR");
}

// Uma cidade em branco não exclui um possível homônimo. A escolha é sempre explícita.
export function condominiumMatches<T extends Pick<AdminCondominium, "name" | "city">>(
  items: readonly T[],
  draft: Pick<CondominiumFormValues, "name" | "city">,
): T[] {
  const name = normalizeCondominiumText(draft.name);
  const city = normalizeCondominiumText(draft.city);
  if (!name) return [];
  return items.filter((item) => {
    const otherCity = normalizeCondominiumText(item.city);
    return (
      normalizeCondominiumText(item.name) === name && (!city || !otherCity || city === otherCity)
    );
  });
}
