import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { gate, listAll, syncProjectMonth, runUpcomingSync } from "./sync.server";
import { addSyncTotals, emptySyncTotals } from "./sync-support";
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

/** Importa apenas proprietários dos imóveis já vinculados; nunca sobrescreve dados do Admin. */
export const importCentralOwners = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  setResponseHeader("Cache-Control", "private, no-store");
  const http = await gate(context, "owners");
  const { data: projects, error: projectsError } = await context.supabase.from("implementation_projects").select("id, owner_id, core_property_id, core_owner_id").not("core_property_id", "is", null);
  if (projectsError) throw new Error("Não foi possível ler os vínculos; importação interrompida.");
  if (!projects?.length) return { linkedProperties: 0, created: 0, linked: 0 };
  const owners = await listAll(http, "owners");
  let created = 0, linked = 0;
  for (const p of projects) {
    const o = owners.find((x) => x.id === p.core_owner_id) ?? owners.find((x) => JSON.stringify(x.properties ?? []).includes(p.core_property_id));
    if (!o) continue;
    const { data: local, error: localError } = await context.supabase.from("owner_records").select("id, phone, email").eq("core_owner_id", o.id).maybeSingle();
    if (localError) throw new Error("Não foi possível conferir o proprietário; importação interrompida.");
    let ownerId = local?.id ?? p.owner_id;
    if (!ownerId) {
      const { data: ins } = await context.supabase.from("owner_records").insert({ name: o.full_name, phone: o.whatsapp || o.phone || null, email: o.email || null, core_owner_id: o.id }).select("id").single();
      if (ins) { ownerId = ins.id; created++; } else throw new Error("Falha ao incluir proprietário; a importação não foi concluída.");
    } else if (!local) {
      const result = await context.supabase.from("owner_records").update({ core_owner_id: o.id }).eq("id", ownerId).is("core_owner_id", null);
      if (result.error) throw new Error("Falha ao salvar vínculo do proprietário; confira a importação parcial.");
    }
    if (ownerId && (!p.owner_id || !p.core_owner_id)) {
      const result = await context.supabase.from("implementation_projects").update({ ...(p.owner_id ? {} : { owner_id: ownerId }), ...(p.core_owner_id ? {} : { core_owner_id: o.id }) }).eq("id", p.id);
      if (result.error) throw new Error("Falha ao vincular proprietário à ficha; confira a importação parcial.");
      linked++;
    }
  }
  return { linkedProperties: projects.length, created, linked };
});
