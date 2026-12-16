import type { OwnerRecord } from "../types/admin";
import { normalizeName, normalizePhone } from "./owner-form-validation";
import type { ImplementationProject } from "../types/core";

type Owner = Pick<OwnerRecord, "lifecycleStatus" | "name" | "phone" | "email" | "document">;
export const ownerFilters = {
  todos: () => true,
  andamento: (o: Owner) => o.lifecycleStatus === "prospect",
  pendencias: (o: Owner) => !o.phone || !o.email || !o.document,
  arquivados: (o: Owner) => o.lifecycleStatus === "inativo",
};

function searchable(value: string) {
  return normalizeName(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** Sinal de revisão administrativa. Uma coincidência não prova titularidade. */
export function possibleDuplicateOwners<T extends Pick<OwnerRecord, "id" | "name" | "phone">>(
  owners: readonly T[],
) {
  const groups = new Map<string, T[]>();
  const seen = new Set<string>();
  for (const owner of owners) {
    const name = searchable(owner.name);
    const phone = normalizePhone(owner.phone);
    if (!name || !/^55\d{10,11}$/.test(phone) || !owner.id || seen.has(owner.id)) continue;
    seen.add(owner.id);
    const key = name + "|" + phone;
    const group = groups.get(key);
    if (group) group.push(owner);
    else groups.set(key, [owner]);
  }
  return Array.from(groups.values()).filter((group) => group.length > 1);
}

export function filterOwners<T extends Owner>(
  owners: readonly T[],
  filter: keyof typeof ownerFilters,
  search: string,
) {
  const term = searchable(search);
  const digits = /^[+0-9(). -]+$/.test(term) ? term.replace(/\D/g, "") : "";
  return owners.filter(
    (o) =>
      ownerFilters[filter](o) &&
      (!term ||
        [o.name, o.phone, o.email].some((v) => v && searchable(v).includes(term)) ||
        (!!digits && normalizePhone(o.phone).includes(digits))),
  );
}

export function ownerPropertyLinks(
  owner: Pick<OwnerRecord, "id" | "coreOwnerId"> | null | undefined,
  projects: readonly ImplementationProject[],
) {
  const linked = projects.filter((item) => item.ownerId === owner?.id && item.corePropertyId);
  const confirmed = linked.filter(
    (item) =>
      !!owner?.coreOwnerId &&
      item.coreOwnerId === owner.coreOwnerId &&
      !projects.some(
        (other) => other.id !== item.id && item.corePropertyId === other.corePropertyId,
      ),
  );
  return { confirmed, pending: linked.length - confirmed.length };
}
