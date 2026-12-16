import type { QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { opportunityPreparationSummaryQuery } from "./opportunity-review";

/** A ficha não precisa carregar os dados de pagamento da planilha de compras. */
export const implementationSuppliesQuery = (implementationId: string) => ({
  queryKey: ["supply_items", implementationId, "pendencias"] as const,
  queryFn: async () => {
    const { data, error, count } = await supabase
      .from("implementation_supply_items")
      .select(
        "id, module, name, room, size, required_qty, existing_qty, status, priority, responsible, blocks_readiness, notes, updated_at",
        { count: "exact" },
      )
      .eq("implementation_id", implementationId)
      .order("display_order")
      .order("created_at")
      .order("id");
    if (error) throw error;
    if (!data || data.length !== count)
      throw new Error("Leitura incompleta dos itens da implantação.");
    return data;
  },
  retry: 1,
});

export function refreshSupplyViews(client: QueryClient, id: string) {
  return Promise.all([
    client.invalidateQueries({ queryKey: ["supply_items", id] }),
    client.invalidateQueries({ queryKey: ["portfolio_supply_items"] }),
    client.invalidateQueries({ queryKey: ["implementation-decisions", "linen", id] }),
    client.invalidateQueries({ queryKey: opportunityPreparationSummaryQuery(id).queryKey }),
  ]);
}
