import type { OwnerRecord } from "../types/admin";
import type { ImplementationProject } from "../types/core";

type Owner = Pick<OwnerRecord, "lifecycleStatus" | "name" | "phone" | "email" | "document">;
export const ownerFilters = {
  todos: () => true,
  andamento: (o: Owner) => o.lifecycleStatus === "prospect",
  pendencias: (o: Owner) => !o.phone || !o.email || !o.document,
  arquivados: (o: Owner) => o.lifecycleStatus === "inativo",
};

export function filterOwners<T extends Owner>(
  owners: readonly T[],
  filter: keyof typeof ownerFilters,
  search: string,
) {
  const term = search.trim().toLowerCase();
  return owners.filter(
    (o) =>
      ownerFilters[filter](o) &&
      (!term || [o.name, o.phone, o.email].some((v) => v?.toLowerCase().includes(term))),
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
