import { useQuery } from "@tanstack/react-query";
import { canAccessModule } from "@/config/navigation";
import { linkedPropertiesQuery } from "@/lib/api/portfolio";
import { implementationsListQuery } from "@/lib/api/queries";
import { useAuthSession } from "@/lib/auth/session";

export function useCondominiumAccess() {
  const auth = useAuthSession();
  const role = auth.status === "not_required" ? "super_admin" : auth.profile?.role;
  const canRead = canAccessModule("condominiums", role);
  return {
    canManage: canRead && canAccessModule("implementation", role),
    canReadProperties: canRead && canAccessModule("properties", role),
  };
}

/** A consulta usa somente os imóveis vinculados ao APP e seus IDs oficiais. */
export function useCondominiumProperties() {
  const { canManage, canReadProperties } = useCondominiumAccess();
  const implementations = useQuery({
    ...implementationsListQuery(),
    enabled: canManage,
    select: (page) =>
      page.data.map((item) => ({
        id: item.id,
        condominiumId: item.condominiumId,
        name: item.nickname,
        unit: item.unit,
        tower: item.tower,
        code: item.code,
        status: item.status,
        to: "/implantacao/$id" as const,
      })),
  });
  const properties = useQuery({
    ...linkedPropertiesQuery(),
    enabled: !canManage && canReadProperties,
    select: (items) =>
      items.map((item) => ({
        ...item,
        tower: null,
        to: "/imoveis/$id" as const,
      })),
  });
  return canManage ? implementations : properties;
}
