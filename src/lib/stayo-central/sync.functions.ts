import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  gate,
  canSyncPayoutProject,
  checkPayoutLink,
  listAll,
  syncProjectMonth,
  runUpcomingSync,
} from "./sync.server";
import { addSyncTotals, emptySyncTotals } from "./sync-support";
import { reconcilePayoutCatalog } from "../payout-catalog";
import { localISODate } from "../local-date";
import {
  readOwnerCandidates,
  resolveLocalOwner,
  selectCurrentOwner,
  type OwnerReview,
} from "./owner-import";
export { monthsFrom } from "./sync-support";

export const syncUpcomingReservations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({
        today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        months: z.number().int().min(1).max(4),
      })
      .parse(i),
  )
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const http = await gate(context);
    return runUpcomingSync(context, http, data.today, data.months);
  });

export const syncCentralReservations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({
        implementationId: z.string().uuid(),
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        fresh: z.boolean().optional(),
      })
      .parse(i),
  )
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const http = await gate(context);
    const { data: proj, error } = await context.supabase
      .from("implementation_projects")
      .select("id,core_property_id,nickname,unit,tower,condominium_name,status")
      .eq("id", data.implementationId)
      .maybeSingle();
    if (error || !proj) throw new Error("Ficha não encontrada.");
    if (!proj.core_property_id)
      return {
        ok: false as const,
        reason: "not_linked" as const,
        imported: 0,
        updated: 0,
        found: 0,
      };
    if (!canSyncPayoutProject(proj.status))
      throw new Error("Ficha pausada, cancelada ou não convertida. Confira a situação do imóvel.");
    await checkPayoutLink(http, proj);
    return {
      ok: true as const,
      reason: null,
      ...(await syncProjectMonth(context, http, proj, data.month, undefined, {
        fresh: data.fresh === true,
        reconcileFinished: true,
      })),
    };
  });

/** Ano inteiro: uma única leitura do Guia e importação mês a mês (mesmas regras do mês). */
export const syncCentralReservationsYear = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({ implementationId: z.string().uuid(), year: z.number().int().min(2020).max(2100) })
      .parse(i),
  )
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const http = await gate(context);
    const { data: proj, error } = await context.supabase
      .from("implementation_projects")
      .select("id,core_property_id,nickname,unit,tower,condominium_name,status")
      .eq("id", data.implementationId)
      .maybeSingle();
    if (error || !proj) throw new Error("Ficha não encontrada.");
    const total = emptySyncTotals();
    if (!proj.core_property_id) return { ok: false as const, ...total };
    if (!canSyncPayoutProject(proj.status))
      throw new Error("Ficha pausada, cancelada ou não convertida. Confira a situação do imóvel.");
    await checkPayoutLink(http, proj);
    const cache = await listAll(http, "reservations", {
      property_id: proj.core_property_id,
      checkin_from: data.year + "-01-01",
      checkin_to: data.year + "-12-31",
    });
    for (let m = 1; m <= 12; m++) {
      const r = await syncProjectMonth(
        context,
        http,
        proj,
        `${data.year}-${String(m).padStart(2, "0")}`,
        cache,
      );
      addSyncTotals(total, r);
    }
    return { ok: true as const, ...total };
  });

/** Importa apenas proprietários de imóveis já vinculados. Não altera contatos ou vínculos existentes. */
export const importCentralOwners = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const http = await gate(context, "owners");
    const db = context.supabase;
    const {
      data: projects,
      count,
      error,
    } = await db
      .from("implementation_projects")
      .select(
        "id, code, nickname, unit, tower, condominium_name, owner_id, core_property_id, core_owner_id, updated_at, implementation_owners(owner_id, role)",
        { count: "exact" },
      )
      .not("core_property_id", "is", null);
    if (error || !projects || ((count != null || projects.length > 0) && count !== projects.length))
      throw new Error("Não foi possível conferir todos os imóveis vinculados.");
    const review: OwnerReview[] = [];
    const result = { linkedProperties: projects.length, created: 0, linked: 0, review };
    if (!projects.length) return result;
    const catalog = reconcilePayoutCatalog(projects, await listAll(http, "properties"));
    const verified = new Set(catalog.ready.map((p) => p.id));
    const owners = readOwnerCandidates(await listAll(http, "owners"));
    const today = localISODate();
    for (const project of projects) {
      const flag = (reason: string) => review.push({ id: project.id, code: project.code, reason });
      if (!verified.has(project.id)) {
        flag("Confira a identificação do imóvel no Guia antes de importar o titular.");
        continue;
      }
      const selected = selectCurrentOwner(project, owners, today);
      if (!selected.owner) {
        flag(selected.reason);
        continue;
      }
      const owner = selected.owner;
      if (
        !project.core_property_id ||
        !project.updated_at ||
        projects.some(
          (other) => other.id !== project.id && other.core_property_id === project.core_property_id,
        )
      ) {
        flag("Confira o vínculo e a versão da ficha do imóvel.");
        continue;
      }
      const readRecords = async () => {
        const records = await db
          .from("owner_records")
          .select("id, core_owner_id, lifecycle_status", { count: "exact" })
          .eq("core_owner_id", owner.id);
        if (records.error || !records.data || records.data.length !== records.count) return null;
        return resolveLocalOwner(project, owner.id, records.data);
      };
      const local = await readRecords();
      if (!local || local.reason) {
        flag(local?.reason ?? "Não foi possível conferir o cadastro no Admin.");
        continue;
      }
      let ownerId = local.id;
      if (!ownerId) {
        const name = owner.full_name?.trim();
        if (!name) {
          flag("Cadastro incompleto no APP.");
          continue;
        }
        const inserted = await db
          .from("owner_records")
          .insert({
            name,
            phone: owner.whatsapp?.trim() || owner.phone?.trim() || null,
            email: owner.email?.trim() || null,
            core_owner_id: owner.id,
          })
          .select("id")
          .single();
        if (inserted.error || !inserted.data) {
          flag("Confira a permissão e o cadastro antes de importar novamente.");
          continue;
        }
        result.created++;
        ownerId = inserted.data.id;
        // A tabela legada não garante unicidade do UUID externo.
        if ((await readRecords())?.id !== ownerId) {
          flag("Confira o cadastro criado antes de vincular esta ficha.");
          continue;
        }
      }
      if (project.owner_id && project.core_owner_id) continue;
      const update = db
        .from("implementation_projects")
        .update({ owner_id: ownerId, core_owner_id: owner.id })
        .eq("id", project.id)
        .eq("core_property_id", project.core_property_id)
        .eq("updated_at", project.updated_at);
      if (project.owner_id) update.eq("owner_id", project.owner_id);
      else update.is("owner_id", null);
      if (project.core_owner_id) update.eq("core_owner_id", project.core_owner_id);
      else update.is("core_owner_id", null);
      const linked = await update.select("id").maybeSingle();
      if (linked.error || linked.data?.id !== project.id) {
        flag("A ficha mudou ou não foi possível gravar. Confira o vínculo.");
        continue;
      }
      result.linked++;
    }
    return result;
  });
