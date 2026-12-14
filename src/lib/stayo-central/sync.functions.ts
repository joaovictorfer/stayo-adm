import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { gate, listAll, syncProjectMonth, runUpcomingSync } from "./sync.server";
import { addSyncTotals, emptySyncTotals } from "./sync-support";
import { handleOwnerImport } from "./owner-import.server";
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
    const { data: proj, error } = await context.supabase.from("implementation_projects")
      .select("id, core_property_id").eq("id", data.implementationId).maybeSingle();
    if (error || !proj) throw new Error("Ficha não encontrada.");
    if (!proj.core_property_id) return { ok: false as const, reason: "not_linked" as const, imported: 0, updated: 0, found: 0 };
    return { ok: true as const, reason: null, ...(await syncProjectMonth(context, http, proj, data.month, undefined, { fresh: data.fresh === true })) };
  });

/** Ano inteiro: uma única leitura do Guia e importação mês a mês (mesmas regras do mês). */
export const syncCentralReservationsYear = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ implementationId: z.string().uuid(), year: z.number().int().min(2020).max(2100) }).parse(i))
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const http = await gate(context);
    const { data: proj, error } = await context.supabase.from("implementation_projects")
      .select("id, core_property_id").eq("id", data.implementationId).maybeSingle();
    if (error || !proj) throw new Error("Ficha não encontrada.");
    const total = emptySyncTotals();
    if (!proj.core_property_id) return { ok: false as const, ...total };
    const cache = await listAll(http, "reservations", { property_id: proj.core_property_id });
    for (let m = 1; m <= 12; m++) {
      const r = await syncProjectMonth(context, http, proj, `${data.year}-${String(m).padStart(2, "0")}`, cache);
      addSyncTotals(total, r);
    }
    return { ok: true as const, ...total };
  });

/** Não aceita ator, titular, contatos, filtro ou IDs de ficha do navegador. */
export const importCentralOwners = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .discriminatedUnion("mode", [
        z.object({ mode: z.literal("preview") }).strict(),
        z
          .object({ mode: z.literal("confirm"), revision: z.string().regex(/^[0-9a-f]{64}$/) })
          .strict(),
      ])
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const http = await gate(context, "owners");
    return handleOwnerImport(context, http, data);
  });
