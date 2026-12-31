import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { readPortfolioPages } from "../api/portfolio-pages";
import { reconcilePayoutCatalog } from "../payout-catalog";
import { gate, listAll } from "./sync.server";

export const readPayoutCatalog = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const http = await gate(context);
    const [projects, remote] = await Promise.all([
      readPortfolioPages((from, to) =>
        context.supabase
          .from("implementation_projects")
          .select(
            "id,code,nickname,condominium_name,unit,tower,owner_id,status,operational_status,core_property_id",
            { count: "exact" },
          )
          .not("core_property_id", "is", null)
          .order("code")
          .order("id")
          .range(from, to),
      ),
      listAll(http, "properties"),
    ]);
    return reconcilePayoutCatalog(projects, remote);
  });
