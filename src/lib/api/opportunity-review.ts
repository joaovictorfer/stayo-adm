import { deriveInventoryState, type InventoryBalance } from "../inventory";
import { supabase } from "../../integrations/supabase/client";

export interface OpportunityPreparationSummary {
  checked: number;
  missing: number;
}

type InventoryReviewRow = {
  inventory_answer: string | null;
};

export function countPreparationReview(
  inventory: InventoryReviewRow[],
  supplies: InventoryBalance[],
): OpportunityPreparationSummary {
  return {
    checked: inventory.filter((item) => item.inventory_answer != null).length,
    missing: supplies.filter((item) => !deriveInventoryState(item).resolved).length,
  };
}

/**
 * Resumo somente-leitura da etapa de preparação.
 *
 * `implementation_supply_items` continua sendo a fonte oficial de faltantes;
 * a revisão não cria uma segunda lista nem materializa novos registros.
 */
export async function loadOpportunityPreparationSummary(
  implementationId: string,
): Promise<OpportunityPreparationSummary> {
  const [inventoryResult, suppliesResult] = await Promise.all([
    supabase
      .from("implementation_guide_items")
      .select("inventory_answer", { count: "exact" })
      .eq("implementation_id", implementationId)
      .eq("guide_type", "inventario")
      .eq("enabled", true),
    supabase
      .from("implementation_supply_items")
      .select("module, required_qty, existing_qty, status, blocks_readiness", { count: "exact" })
      .eq("implementation_id", implementationId),
  ]);

  if (inventoryResult.error) throw inventoryResult.error;
  if (suppliesResult.error) throw suppliesResult.error;

  if (
    inventoryResult.count !== inventoryResult.data.length ||
    suppliesResult.count !== suppliesResult.data.length
  )
    throw new Error("Leitura incompleta da preparação.");

  return countPreparationReview(inventoryResult.data, suppliesResult.data);
}

export const opportunityPreparationSummaryQuery = (implementationId: string) => ({
  queryKey: ["opportunity", "review", "preparation", implementationId] as const,
  queryFn: () => loadOpportunityPreparationSummary(implementationId),
  retry: 1,
});
