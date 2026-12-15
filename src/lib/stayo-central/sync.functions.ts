import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isReviewError, readReviewScope } from "../c1-review";
import { gate, listAll, projectInReview, syncSelected, runUpcomingSync } from "./sync.server";
import { monthsFrom } from "./sync-support";
export { monthsFrom } from "./sync-support";

export const syncUpcomingReservations = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), months: z.number().int().min(1).max(4) }).parse(i))
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const http = await gate(context);
    return runUpcomingSync(context, http, data.today, data.months);
  });

export const syncCentralReservations = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ implementationId: z.string().uuid(), month: z.string().regex(/^\d{4}-\d{2}$/), fresh: z.boolean().optional() }).parse(i))
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const http = await gate(context);
    return syncSelected(context, http, data.implementationId, [data.month], data.fresh === true);
  });

/** Ano inteiro: uma única leitura do Guia e importação mês a mês (mesmas regras do mês). */
export const syncCentralReservationsYear = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ implementationId: z.string().uuid(), year: z.number().int().min(2020).max(2100) }).parse(i))
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const http = await gate(context);
    return syncSelected(context, http, data.implementationId, monthsFrom(`${data.year}-01-01`, 12));
  });

// Proposta C1 ainda fora das migrations. A RPC faz a criação e o vínculo na
// mesma transação, com as políticas do usuário e nova leitura da ficha.
type OwnerRpc = {
  rpc(
    name: "c1_import_owner",
    args: {
      p_implementation_id: string;
      p_core_property_id: string;
      p_core_owner_id: string;
      p_name: string;
      p_phone: string | null;
      p_email: string | null;
    },
  ): PromiseLike<{ data: unknown; error: unknown }>;
};
const ownerResult = z.object({ created: z.boolean(), linked: z.boolean() });

/** O lote global mantém a seleção de imóveis vinculados e relata as exclusões temporárias. */
export const importCentralOwners = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const http = await gate(context, "owners");
    const { data: projects, error: projectsError } = await context.supabase
      .from("implementation_projects")
      .select("id, code, core_property_id, core_owner_id")
      .not("core_property_id", "is", null);
    if (projectsError)
      throw new Error("Não foi possível ler os vínculos. Importação interrompida.");

    const scope = await readReviewScope(context.supabase);
    const result = {
      linkedProperties: projects.length,
      created: 0,
      linked: 0,
      skippedProjects: [] as string[],
      unresolvedOwners: [] as string[],
    };
    const selected = projects.filter((p) => {
      if (!projectInReview(scope, p)) return true;
      result.skippedProjects.push(p.code);
      return false;
    });
    if (!selected.length) return result;

    const owners = await listAll(http, "owners");
    const db = context.supabase as unknown as OwnerRpc;
    for (const p of selected) {
      if (!p.core_property_id) continue;
      const currentScope = await readReviewScope(context.supabase);
      if (projectInReview(currentScope, p)) {
        result.skippedProjects.push(p.code);
        continue;
      }
      const matches = owners.filter(
        (x) =>
          Array.isArray(x.properties) &&
          x.properties.some(
            (link: { property_id?: unknown } | null) => link?.property_id === p.core_property_id,
          ),
      );
      // Não escolher o primeiro coproprietário nem usar o cadastro local como prova.
      const owner = matches[0];
      if (matches.length !== 1 || !owner || (p.core_owner_id && owner.id !== p.core_owner_id)) {
        result.unresolvedOwners.push(p.code);
        continue;
      }
      const { data, error } = await db.rpc("c1_import_owner", {
        p_implementation_id: p.id,
        p_core_property_id: p.core_property_id,
        p_core_owner_id: owner.id,
        p_name: owner.full_name,
        p_phone: owner.whatsapp || owner.phone || null,
        p_email: owner.email || null,
      });
      if (isReviewError(error)) {
        result.skippedProjects.push(p.code);
        continue;
      }
      const answer = ownerResult.safeParse(data);
      if (error || !answer.success)
        throw new Error("Falha ao importar proprietário. Confira as fichas já processadas.");
      if (answer.data.created) result.created++;
      if (answer.data.linked) result.linked++;
    }
    return result;
  });
