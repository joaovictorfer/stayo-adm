import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { readFinanceContract } from "./finance-contract";
import { FINANCE_RECEIVABLE_PATH, hasCurrentFinanceContract, writeFinanceContractMarker } from "../finance-contract-version";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isValidCpf } from "../owner-form-validation";

/**
 * Leitura do Guia STAYO → Admin. Reservas entram no relatório de repasse
 * (upsert por central_reservation_id); proprietários só trazem nome/contato
 * básico — a parte contratual é sempre completada aqui no Admin.
 */
const loose = z.object({ data: z.any() }).passthrough();

async function gate(ctx: { supabase: any }) {
  const { data, error } = await ctx.supabase.rpc("has_admin_role", { roles: ["super_admin", "admin", "finance", "operations"] });
  if (error || data !== true) throw new Error("Acesso restrito à equipe autorizada.");
  const token = process.env["STAYO_API_TOKEN"];
  if (!token) throw new Error("Conexão com o Guia STAYO não configurada.");
  const { createCentralHttp } = await import("./http.server");
  return createCentralHttp({ token });
}

async function listAll(http: any, resource: "reservations" | "owners" | "properties", extra: Record<string, string> = {}) {
  const items: any[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const res = await http.get(`/admin/${resource}`, loose, { limit: "100", ...extra, ...(cursor ? { cursor } : {}) });
    if (!res.ok) throw new Error("Não foi possível consultar o Guia STAYO agora.");
    const d = res.data.data;
    items.push(...(d?.items ?? []));
    if (!d?.page?.has_more || !d.page.next_cursor) break;
    cursor = d.page.next_cursor;
  }
  return items;
}

const channelOf = (c: string) => {
  const v = (c || "").toLowerCase();
  return v.includes("airbnb") ? "airbnb" : v.includes("booking") ? "booking" : v.includes("decolar") ? "decolar" : v.includes("diret") ? "direta" : "outro";
};
const cents = (m: any): number | null => (typeof m?.cents === "number" && m.cents >= 0 ? m.cents : null);

/** Importa (sem duplicar, por central_reservation_id) as reservas de um imóvel num mês; preserva valores ajustados manualmente. */
async function syncProjectMonth(context: any, http: any, proj: { id: string; core_property_id: string | null }, month: string, cache?: any[]) {
  const data = { month };
    const { data: cond } = await context.supabase.from("implementation_contract_conditions").select("payout_mode").eq("implementation_id", proj.id).limit(1).maybeSingle();
    const auto = (cond as any)?.payout_mode === "platform_auto";

    const all = cache ?? await listAll(http, "reservations", { property_id: proj.core_property_id ?? "" });
    const rows = all.filter((r) => r.property_id === proj.core_property_id && !r.is_block && r.status !== "cancelled" && String(r.checkin_date).startsWith(data.month));

    const { data: existing } = await context.supabase.from("payout_reservations").select("central_reservation_id,payout_flow,manual_amounts,notes")
      .in("central_reservation_id", rows.length ? rows.map((r) => r.id) : ["00000000-0000-0000-0000-000000000000"]);
    const known = new Set((existing ?? []).map((e: any) => e.central_reservation_id));

    let imported = 0, updated = 0, legacy = 0;
    for (const r of rows) {
      // Campos v1.2 na raiz de data do endpoint financeiro; statement só traz titular e legado.
      const [st, financeResult] = await Promise.all([
        http.get(`/admin/reservations/${r.id}/statement`, loose),
        http.get(`${FINANCE_RECEIVABLE_PATH}/${r.id}`, loose),
      ]);
      const fin = st.ok ? st.data.data?.finance : null;
      const has = fin && fin.status !== "unavailable";
      const existingRow = existing?.find((e: any) => e.central_reservation_id === r.id) as any;
      const base: Record<string, any> = {
        implementation_id: proj.id, central_reservation_id: r.id, channel: channelOf(r.channel),
        reservation_code: r.reservation_code ?? r.external_reservation_id ?? null,
        guest_name: (st.ok && st.data.data?.titular_guest?.name) || r.guest_name || "Hóspede",
        checkin_date: r.checkin_date, checkout_date: r.checkout_date,
      };
      // Um CPF omitido, restrito ou inválido nunca apaga o documento salvo.
      const titular = st.ok ? st.data.data?.titular_guest : null;
      if (titular?.status === "resolved" && typeof titular.cpf === "string" && isValidCpf(titular.cpf)) {
        base["guest_cpf"] = titular.cpf.replace(/\D/g, "");
      }
      const missing: string[] = [];
      const manual: string[] = existingRow?.manual_amounts ?? [];
      const flow = existingRow?.payout_flow ?? (auto && base["channel"] === "airbnb" ? "platform_auto" : "stayo");
      const receivable = financeResult.ok && financeResult.data.data?.reservation_id === r.id ? financeResult.data.data : null;
      const contract = receivable ? readFinanceContract(receivable) : null;
      const malformedContract = financeResult.ok && !contract;
      const canUseLegacy = !financeResult.ok && !hasCurrentFinanceContract(existingRow);
      const setKnown = (key: string, value: number | null) => {
        if (value !== null) base[`${key}_cents`] = value;
        else if (!existingRow) base[`${key}_cents`] = 0;
        // Campo desconhecido preserva o último valor, mas o marcador mantém o saldo preliminar.
      };
      if (contract) {
        missing.push(...contract.markers);
        for (const key of ["gross", "cleaning", "platform_fee"] as const) setKnown(key, contract.values[key] ?? null);
        if (flow === "platform_auto") setKnown("owner_direct", contract.ownerReceivedDirect);
        base["notes"] = writeFinanceContractMarker(existingRow?.notes, true);
        base["missing_amounts"] = missing;
      } else if (malformedContract) {
        // HTTP 200 divergente é inconsistência; nunca recai no legado nem apaga valores existentes.
        missing.push("inconsistent");
        if (!existingRow) for (const k of ["gross", "cleaning", "platform_fee", "owner_direct"]) base[`${k}_cents`] = 0;
        base["missing_amounts"] = missing;
      } else if (canUseLegacy) {
        // Compatibilidade documentada até o App publicar/liberar finance:read.
        const pick = (key: string, m: any) => { const v = has ? cents(m) : null; if (v === null) missing.push(key); return v ?? 0; };
        base["gross_cents"] = pick("gross", fin?.gross);
        base["cleaning_cents"] = pick("cleaning", fin?.cleaning);
        base["platform_fee_cents"] = pick("platform_fee", fin?.platform_fee);
        if (flow === "platform_auto") {
          const owner = fin?.payout?.owner_payout;
          base["owner_direct_cents"] = pick("owner_direct", owner?.origin !== "estimated" && owner?.reliability === "confirmed" ? owner : null);
        }
        missing.push("legacy_unreconciled");
        base["notes"] = writeFinanceContractMarker(existingRow?.notes, false);
        base["missing_amounts"] = missing;
        legacy++;
      }
      // Falha de consulta ou indisponibilidade após uma leitura v1.2 preserva todos os valores.
      if ((!st.ok && existingRow && !contract) || (!contract && !malformedContract && !canUseLegacy)) {
        for (const k of ["gross_cents", "cleaning_cents", "platform_fee_cents", "owner_direct_cents", "missing_amounts", "notes"]) delete base[k];
      }
      for (const k of manual) { delete base[`${k}_cents`]; const i = missing.indexOf(k); if (i >= 0) missing.splice(i, 1); }
      if (known.has(r.id)) {
        const { error: e } = await context.supabase.from("payout_reservations").update(base as any).eq("central_reservation_id", r.id);
        if (!e) updated++;
      } else {
        base["payout_flow"] = auto && base["channel"] === "airbnb" ? "platform_auto" : "stayo";
        base["created_by"] = context.userId;
        const { error: e } = await context.supabase.from("payout_reservations").insert(base as any);
        if (!e) imported++;
      }
    }
    // Reservas importadas antes e que deixaram de valer no Guia (canceladas, bloqueio, outra data/imóvel)
    // saem do relatório; as que têm ajuste manual com histórico ficam e são sinalizadas para revisão.
    const [y = 0, m = 1] = data.month.split("-").map(Number);
    const next = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`;
    const valid = new Set(rows.map((r) => r.id));
    const { data: local } = await context.supabase.from("payout_reservations").select("id,central_reservation_id,manual_amounts")
      .eq("implementation_id", proj.id).not("central_reservation_id", "is", null).gte("checkin_date", `${data.month}-01`).lt("checkin_date", next);
    let removed = 0, kept = 0;
    for (const row of (local ?? []) as any[]) {
      if (valid.has(row.central_reservation_id)) continue;
      if ((row.manual_amounts?.length ?? 0) > 0) { kept++; continue; }
      const { error: e } = await context.supabase.from("payout_reservations").delete().eq("id", row.id);
      if (!e) removed++;
    }
    return { imported, updated, found: rows.length, removed, kept, legacy };
}

export const monthsFrom = (today: string, n: number) => Array.from({ length: n }, (_, i) => {
  const [y, m] = today.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + i, 1));
  return d.toISOString().slice(0, 7);
});

/** Próximas reservas de todos os imóveis em operação vinculados ao Guia: mês atual + próximos meses. Rotinas de limpeza nascem pelo gatilho do banco. */
export const syncUpcomingReservations = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), months: z.number().int().min(1).max(4) }).parse(i))
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const http = await gate(context);
    return runUpcomingSync(context, http, data.today, data.months);
  });

/** Núcleo compartilhado pela busca manual, pela busca ao abrir a tela e pela recorrência de 15 min. */
export async function runUpcomingSync(context: { supabase: any }, http: any, today: string, months: number) {
    const { data: projects, error } = await context.supabase.from("implementation_projects")
      .select("id, core_property_id").eq("operational_status", "operacao").not("core_property_id", "is", null);
    if (error) throw new Error("Não foi possível ler os imóveis.");
    const total = { properties: 0, imported: 0, updated: 0, removed: 0, kept: 0, failed: 0, legacy: 0 };
    for (const proj of projects ?? []) {
      try {
        const all = await listAll(http, "reservations", { property_id: proj.core_property_id });
        for (const month of monthsFrom(today, months)) {
          const r = await syncProjectMonth(context, http, proj, month, all);
          total.imported += r.imported; total.updated += r.updated; total.removed += r.removed; total.kept += r.kept; total.legacy += r.legacy;
        }
        total.properties++;
      } catch { total.failed++; }
    }
    return total;
}

export const syncCentralReservations = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ implementationId: z.string().uuid(), month: z.string().regex(/^\d{4}-\d{2}$/) }).parse(i))
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const http = await gate(context);
    const { data: proj, error } = await context.supabase.from("implementation_projects")
      .select("id, core_property_id").eq("id", data.implementationId).maybeSingle();
    if (error || !proj) throw new Error("Ficha não encontrada.");
    if (!proj.core_property_id) return { ok: false as const, reason: "not_linked" as const, imported: 0, updated: 0, found: 0 };
    return { ok: true as const, reason: null, ...(await syncProjectMonth(context, http, proj, data.month)) };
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
    const total = { imported: 0, updated: 0, found: 0, removed: 0, kept: 0, legacy: 0 };
    if (!proj.core_property_id) return { ok: false as const, ...total };
    const cache = await listAll(http, "reservations", { property_id: proj.core_property_id });
    for (let m = 1; m <= 12; m++) {
      const r = await syncProjectMonth(context, http, proj, `${data.year}-${String(m).padStart(2, "0")}`, cache);
      for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += r[k];
    }
    return { ok: true as const, ...total };
  });

/** Importa apenas proprietários dos imóveis já vinculados; nunca sobrescreve dados do Admin. */
export const importCentralOwners = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  setResponseHeader("Cache-Control", "private, no-store");
  const http = await gate(context);
  const { data: projects } = await context.supabase.from("implementation_projects").select("id, owner_id, core_property_id, core_owner_id").not("core_property_id", "is", null);
  if (!projects?.length) return { linkedProperties: 0, created: 0, linked: 0 };
  const owners = await listAll(http, "owners");
  let created = 0, linked = 0;
  for (const p of projects) {
    const o = owners.find((x) => x.id === p.core_owner_id) ?? owners.find((x) => JSON.stringify(x.properties ?? []).includes(p.core_property_id));
    if (!o) continue;
    const { data: local } = await context.supabase.from("owner_records").select("id, phone, email").eq("core_owner_id", o.id).maybeSingle();
    let ownerId = local?.id ?? p.owner_id;
    if (!ownerId) {
      const { data: ins } = await context.supabase.from("owner_records").insert({ name: o.full_name, phone: o.whatsapp || o.phone || null, email: o.email || null, core_owner_id: o.id }).select("id").single();
      if (ins) { ownerId = ins.id; created++; }
    } else if (!local) {
      await context.supabase.from("owner_records").update({ core_owner_id: o.id }).eq("id", ownerId).is("core_owner_id", null);
    }
    if (ownerId && (!p.owner_id || !p.core_owner_id)) {
      await context.supabase.from("implementation_projects").update({ ...(p.owner_id ? {} : { owner_id: ownerId }), ...(p.core_owner_id ? {} : { core_owner_id: o.id }) }).eq("id", p.id);
      linked++;
    }
  }
  return { linkedProperties: projects.length, created, linked };
});
