import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Enums } from "@/integrations/supabase/types";
import { z } from "zod";
import { readFinanceContract } from "./finance-contract";
import { FINANCE_RECEIVABLE_PATH, hasCurrentFinanceContract, writeFinanceContractMarker } from "../finance-contract-version";
import { identityPendingMarkers } from "../payout-identity";
import { readStatementIdentity } from "./statement-identity";
import { createCentralHttp } from "./http.server";
import { addSyncTotals, emptySyncTotals, mapSyncPool, monthsFrom, validateSyncPage, type SyncIssue } from "./sync-support";

const loose = z.object({ data: z.any() }).passthrough();
export async function gate(
  ctx: { supabase: Pick<SupabaseClient<Database>, "rpc"> },
  resource: "reservations" | "owners" = "reservations",
) {
  // As reservas exigem leitura de repasses. A importação de proprietários
  // exige também permissão de escrita em owner_records.
  const roles: Enums<"admin_role">[] = ["super_admin", "admin"];
  if (resource === "reservations") roles.push("finance");
  const { data, error } = await ctx.supabase.rpc("has_admin_role", { roles });
  if (error || data !== true) {
    throw new Error(
      resource === "reservations"
        ? "A sincronização exige permissão para conferir os repasses. Nenhuma reserva foi alterada."
        : "Acesso restrito à equipe autorizada.",
    );
  }
  const token = process.env["STAYO_API_TOKEN"];
  if (!token) throw new Error("Conexão com o Guia STAYO não configurada.");
  return createCentralHttp({ token });
}

export async function listAll(http: any, resource: "reservations" | "owners" | "properties", extra: Record<string, string> = {}) {
  const items: any[] = []; const seenIds = new Set<string>(); const seenCursors = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < 20; page++) {
    const res = await http.get(`/admin/${resource}`, loose, { limit: "100", ...extra, ...(cursor ? { cursor } : {}) });
    if (!res.ok) throw new Error("Não foi possível consultar a lista do STAYO APP. Os registros anteriores foram preservados.");
    const validated = validateSyncPage(res.data.data, seenIds, seenCursors);
    items.push(...validated.items); cursor = validated.cursor;
    if (!cursor) return items;
  }
  throw new Error("A lista excedeu o limite de páginas; a atualização foi interrompida sem remover registros.");
}

const channelOf = (c: string) => {
  const v = (c || "").toLowerCase();
  return v.includes("airbnb") ? "airbnb" : v.includes("booking") ? "booking" : v.includes("decolar") ? "decolar" : v.includes("diret") ? "direta" : "outro";
};
const cents = (m: any): number | null => (typeof m?.cents === "number" && m.cents >= 0 ? m.cents : null);

/** Importa (sem duplicar, por central_reservation_id) as reservas de um imóvel num mês; preserva valores ajustados manualmente. */
export async function syncProjectMonth(context: any, http: any, proj: { id: string; core_property_id: string | null }, month: string, cache?: any[], options: { fresh?: boolean } = {}) {
  const data = { month };
  const totals = emptySyncTotals();
  const { data: cond, error: condError } = await context.supabase.from("implementation_contract_conditions").select("payout_mode").eq("implementation_id", proj.id).limit(1).maybeSingle();
  if (condError) throw new Error("Não foi possível ler a configuração de repasse; nenhum registro foi alterado.");
  const auto = cond?.payout_mode === "platform_auto";
  const all = cache ?? await listAll(http, "reservations", { property_id: proj.core_property_id ?? "" });
  const rows = all.filter((r) => r.property_id === proj.core_property_id && !r.is_block && r.status !== "cancelled" && String(r.checkin_date).startsWith(month));
  totals.found = rows.length;
  // Read all linked rows first: a moved reservation may belong to a settled competence.
  const { data: existing, error: existingError } = await context.supabase.from("payout_reservations").select("*").eq("implementation_id", proj.id).limit(1001);
  const { data: transfers, error: transferError } = await context.supabase.from("payout_transfers").select("competence").eq("implementation_id", proj.id).limit(1001);
  const { data: tasks, error: taskError } = await context.supabase.from("op_tasks").select("payout_reservation_id,status,completed_at").eq("implementation_id", proj.id).limit(1001);
  if (existingError || transferError || taskError || existing?.length > 1000 || transfers?.length > 1000 || tasks?.length > 1000) throw new Error("Não foi possível conferir o histórico completo; nenhum registro foi alterado.");
  const paidMonths = new Set((transfers ?? []).map((t: any) => t.competence));
  const doneIds = new Set((tasks ?? []).filter((t: any) => t.completed_at || /conclu|cancel|feito|done/i.test(t.status)).map((t: any) => t.payout_reservation_id));
  // Reimportação do zero só respeita competências com repasse registrado; o registro mantém o id, então rotinas concluídas não se perdem.
  const protectedRow = (row: any) => row && (paidMonths.has(String(row.checkin_date).slice(0, 7)) || (!options.fresh && doneIds.has(row.id)) || (!options.fresh && (row.payout_flow === "platform_auto" && row.owner_direct_cents > 0 && !row.missing_amounts?.some((k: string) => ["owner_direct", "payout_pending"].includes(k)))));
  // Protect the whole paid competence, including new arrivals, to keep its recorded statement immutable.
  if (paidMonths.has(month)) { totals.protected = rows.length; return totals; }
  const known = new Map<string, any>((existing ?? []).map((e: any) => [e.central_reservation_id, e]));
  // Provider reads run in a three-slot pool; database writes happen afterwards.
  const readings = await mapSyncPool(rows, async (r: any) => {
    const saved = known.get(r.id);
    // Uma reserva movida de competência paga também preserva a identidade histórica.
    if (saved && paidMonths.has(String(saved.checkin_date).slice(0, 7)))
      return { r, protected: true as const, st: null };
    if (protectedRow(saved)) return { r, protected: true as const, st: await http.get(`/admin/reservations/${r.id}/statement`, loose) };
    const [st, financeResult] = await Promise.all([
      http.get(`/admin/reservations/${r.id}/statement`, loose),
      http.get(`${FINANCE_RECEIVABLE_PATH}/${r.id}`, loose),
    ]);
    return { r, protected: false as const, st, financeResult };
  });
  // Reserva sem recebível no financeiro do STAYO APP (HTTP 404) não faz parte do relatório de repasse.
  const outsideFinance = new Set(readings.filter((x) => !x.protected && !x.financeResult.ok && x.financeResult.kind === "not_found").map((x) => x.r.id));
  totals.found -= outsideFinance.size;
  for (const reading of readings) {
      const { r } = reading;
    const issue = (kind: SyncIssue["kind"], reason: string) =>
      totals.issues.push({
        code: r.reservation_code ?? r.external_reservation_id ?? "Sem código",
        kind,
        reason,
      });
    const savedRow = known.get(r.id);
      if (reading.protected) {
        totals.protected++;
      if (reading.st === null) continue;
      // Identidade é um conjunto; documentos isolados nunca são anexados ao nome salvo.
      const identity = readStatementIdentity(reading.st.ok ? reading.st.data.data : null, {
        reservationId: r.id,
        propertyId: proj.core_property_id,
      });
      if (!reading.st.ok) {
        totals.failed++;
        issue("statement", "Titular não consultado; nome e documento anteriores preservados.");
      }
      if (!identity.complete) {
        totals.preserved++;
        issue("identity", identity.reason);
      }
      const patch = {
        ...(identity.complete ? identity.values : {}),
        missing_amounts: identityPendingMarkers(savedRow?.missing_amounts, identity.complete),
      };
      const { error } = await context.supabase
        .from("payout_reservations")
        .update(patch)
        .eq("central_reservation_id", r.id);
      if (error) {
        totals.failed++;
        issue(
          "write",
          "Falha ao salvar a identidade do registro protegido; confira este registro.",
        );
      }
        continue;
      }
      if (outsideFinance.has(r.id)) continue;
      const { st, financeResult } = reading;
      if (!st.ok) issue("statement", "Titular não consultado; nome e documento anteriores preservados.");
      if (!financeResult.ok) issue("finance", `Consulta financeira falhou (${financeResult.kind}); valores anteriores preservados quando existentes.`);
      if (!st.ok || !financeResult.ok) totals.failed++;
      const fin = st.ok ? st.data.data?.finance : null;
      const has = fin && fin.status !== "unavailable";
      // Reimportação do zero: com as duas leituras válidas, nenhum valor anterior é reaproveitado (mantém só o id, para não soltar rotinas e checklists).
      const existingRow = options.fresh && st.ok && financeResult.ok ? undefined : savedRow;
      const base: Record<string, any> = {
        implementation_id: proj.id, central_reservation_id: r.id, channel: channelOf(r.channel),
        reservation_code: r.reservation_code ?? r.external_reservation_id ?? null,
        checkin_date: r.checkin_date, checkout_date: r.checkout_date,
      };
    const identity = readStatementIdentity(st.ok ? st.data.data : null, {
      reservationId: r.id,
      propertyId: proj.core_property_id,
    });
    if (identity.complete) Object.assign(base, identity.values);
    else {
      issue("identity", identity.reason);
      // Inclusive em fresh, nome/CPF/documento existentes permanecem juntos.
      if (!savedRow)
        Object.assign(base, {
          guest_name: r.guest_name || "Hóspede",
          guest_cpf: null,
          guest_document: null,
        });
    }
      const missing: string[] = [];
      const manual: string[] = savedRow?.manual_amounts ?? [];
      const receivable = financeResult.ok && financeResult.data.data?.reservation_id === r.id ? financeResult.data.data : null;
      const contract = receivable ? readFinanceContract(receivable) : null;
      // O STAYO APP é a fonte de quem recebeu: pagamento direto informado define a modalidade da reserva.
      const appFlow = contract && base["channel"] === "airbnb"
        ? (["confirmed", "pending_confirmation"].includes(contract.payoutStatus ?? "") ? "platform_auto" : contract.payoutStatus === "not_applicable" ? "stayo" : null)
        : null;
      const flow = appFlow ?? existingRow?.payout_flow ?? (auto && base["channel"] === "airbnb" ? "platform_auto" : "stayo");
      if (appFlow) base["payout_flow"] = appFlow;
      if (savedRow && !existingRow) { base["payout_flow"] = flow; if (flow !== "platform_auto") base["owner_direct_cents"] = 0; }
      const malformedContract = financeResult.ok && !contract;
      if (malformedContract) { totals.failed++; issue("finance", "Resposta financeira inválida; valores anteriores preservados e registro sinalizado para revisão."); }
      const canUseLegacy = !financeResult.ok && !hasCurrentFinanceContract(existingRow);
      const setKnown = (key: string, value: number | null) => {
        if (value !== null) base[`${key}_cents`] = value;
        else if (!existingRow) base[`${key}_cents`] = 0;
        // Campo desconhecido preserva o último valor, mas o marcador mantém o saldo preliminar.
      };
      if (contract) {
        missing.push(...contract.markers);
        // Recebível sem bruto/taxa, mas o App já tem o valor real lido do canal: usa esse valor em vez de "Não informado".
        const obs = st.ok ? (st.data.data?.finance as any)?.channel_observation : null;
        let observed = false;
        for (const key of ["gross", "cleaning", "platform_fee"] as const) {
          let v = contract.values[key] ?? null;
          const o = obs?.[key];
          if (v === null && o?.origin === "real" && Number.isInteger(o?.cents) && o.cents >= 0 && !missing.includes(`classify:${key}`)) {
            v = o.cents; observed = true;
            const i = missing.indexOf(key); if (i >= 0) missing.splice(i, 1);
          }
          setKnown(key, v);
        }
        if (observed) issue("finance", "Bruto/taxa ainda não conciliados no financeiro do App; usado o valor real informado pelo canal.");
        if (flow === "platform_auto") setKnown("owner_direct", contract.ownerReceivedDirect);
        base["notes"] = writeFinanceContractMarker(savedRow?.notes, true);
        base["missing_amounts"] = missing;
      } else if (malformedContract) {
        // HTTP 200 divergente é inconsistência; nunca recai no legado nem apaga valores existentes.
        missing.push("inconsistent");
        if (!existingRow) for (const k of ["gross", "cleaning", "platform_fee", "owner_direct"]) base[`${k}_cents`] = 0;
        base["missing_amounts"] = missing;
      } else if (canUseLegacy) {
        // Compatibilidade documentada até o App publicar/liberar finance:read.
        const pick = (key: string, m: any) => { const v = has ? cents(m) : null; if (v === null) missing.push(key); return v ?? null; };
        setKnown("gross", pick("gross", fin?.gross));
        setKnown("cleaning", pick("cleaning", fin?.cleaning));
        setKnown("platform_fee", pick("platform_fee", fin?.platform_fee));
        if (flow === "platform_auto") {
          const owner = fin?.payout?.owner_payout;
          setKnown("owner_direct", pick("owner_direct", owner?.origin !== "estimated" && owner?.reliability === "confirmed" ? owner : null));
        }
        missing.push("legacy_unreconciled");
        base["notes"] = writeFinanceContractMarker(savedRow?.notes, false);
        base["missing_amounts"] = missing;
        totals.legacy++;
      }
      // Falha de consulta ou indisponibilidade após uma leitura v1.2 preserva todos os valores.
      if ((!st.ok && existingRow && !contract) || (!contract && !malformedContract && !canUseLegacy)) {
        for (const k of ["gross_cents", "cleaning_cents", "platform_fee_cents", "owner_direct_cents", "missing_amounts", "notes"]) delete base[k];
      }
      for (const k of manual) { delete base[`${k}_cents`]; const i = missing.indexOf(k); if (i >= 0) missing.splice(i, 1); }
      // Sem classificação do App, a reserva Airbnb segue pendente de confirmação de quem recebeu.
      const flowUnknown = !appFlow && !cond?.payout_mode && base["channel"] === "airbnb";
      if (flowUnknown) issue("flow", "STAYO APP ainda não informou quem recebeu; modalidade mantida para revisão.");
      const pendingBase: string[] = base["missing_amounts"] ?? existingRow?.missing_amounts ?? [];
      if (flowUnknown) base["missing_amounts"] = [...new Set([...pendingBase, "payout_flow_pending"])];
      else if (appFlow) base["missing_amounts"] = pendingBase.filter(k => k !== "payout_flow_pending");
    // Por último: nenhum caminho financeiro/manual pode apagar a pendência de identidade.
    base["missing_amounts"] = identityPendingMarkers(
      base["missing_amounts"] ?? savedRow?.missing_amounts,
      identity.complete,
    );
    if (((!financeResult.ok || !st.ok) && existingRow) || (!identity.complete && savedRow))
      totals.preserved++;
      if (known.has(r.id)) {
        const { error: e } = await context.supabase.from("payout_reservations").update(base as any).eq("central_reservation_id", r.id);
        if (!e) totals.updated++; else { totals.failed++; issue("write", "Falha ao salvar a atualização; confira este registro."); }
      } else {
        base["payout_flow"] = flow;
        base["created_by"] = context.userId;
        const { error: e } = await context.supabase.from("payout_reservations").insert(base as any);
        if (!e) { totals.imported++; known.set(r.id, base); } else { totals.failed++; issue("write", "Falha ao incluir a reserva; confira este registro."); }
      }
    }
    // Reservas importadas antes e que deixaram de valer no Guia (canceladas, bloqueio, outra data/imóvel)
    // saem do relatório; as que têm ajuste manual com histórico ficam e são sinalizadas para revisão.
    const [y = 0, m = 1] = data.month.split("-").map(Number);
    const next = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`;
    const valid = new Set(rows.filter((r) => !outsideFinance.has(r.id)).map((r) => r.id));
    const local = (existing ?? []).filter((r: any) => r.central_reservation_id && r.checkin_date >= `${month}-01` && r.checkin_date < next);
    for (const row of local) {
      if (valid.has(row.central_reservation_id)) continue;
      if (protectedRow(row)) { totals.protected++; continue; }
      if ((row.manual_amounts?.length ?? 0) > 0) { totals.kept++; continue; }
      const { error: e } = await context.supabase.from("payout_reservations").delete().eq("id", row.id);
      if (!e) totals.removed++; else { totals.failed++; totals.issues.push({ code: row.reservation_code ?? "Sem código", kind: "remove", reason: "Falha ao retirar reserva cancelada ou movida; registro preservado para revisão." }); }
    }
    return totals;
}


export async function runUpcomingSync(context: { supabase: any }, http: any, today: string, months: number) {
    const { data: projects, error } = await context.supabase.from("implementation_projects")
      .select("id, core_property_id").eq("operational_status", "operacao").not("core_property_id", "is", null);
    if (error) throw new Error("Não foi possível ler os imóveis.");
    const total = { ...emptySyncTotals(), properties: 0, failedProperties: 0 };
    for (const proj of projects ?? []) {
      try {
        const all = await listAll(http, "reservations", { property_id: proj.core_property_id });
        for (const month of monthsFrom(today, months)) {
          const r = await syncProjectMonth(context, http, proj, month, all);
          addSyncTotals(total, r);
        }
        total.properties++;
      } catch { total.failed++; total.failedProperties++; }
    }
    return total;
}

