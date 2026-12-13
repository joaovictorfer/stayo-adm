import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../integrations/supabase/types";

/** A conferência da lista e a emissão exigem exatamente o mesmo acesso. */
export async function requireLetterProject(db: SupabaseClient<Database>, implementationId: string) {
  const { data: allowed, error } = await db.rpc("has_admin_role", {
    roles: ["super_admin", "admin", "commercial", "operations"],
  });
  if (error || allowed !== true) throw new Error("Carta restrita à equipe autorizada.");
  const { data: project, error: projectError } = await db
    .from("implementation_projects")
    .select("id,code")
    .eq("id", implementationId)
    .maybeSingle();
  if (projectError || !project) throw new Error("Ficha indisponível para geração.");
  return project;
}
