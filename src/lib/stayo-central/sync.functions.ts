import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { gate, syncSelected, runUpcomingSync } from "./sync.server";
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
    const { handleOwnerImport } = await import("./owner-import.server");
    return handleOwnerImport(context, http, data);
  });
