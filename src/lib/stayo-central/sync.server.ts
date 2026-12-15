import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { isReviewError, isUnderReview, readReviewScope, type ReviewScope } from "../c1-review";
import { readFinanceContract } from "./finance-contract";
import { FINANCE_RECEIVABLE_PATH, hasCurrentFinanceContract, writeFinanceContractMarker } from "../finance-contract-version";
import { identityPendingMarkers } from "../payout-identity";
import { readStatementIdentity } from "./statement-identity";
import { createCentralHttp } from "./http.server";
import { addSyncTotals, emptySyncTotals, mapSyncPool, monthsFrom, validateSyncPage, type SyncIssue } from "./sync-support";

const loose = z.object({ data: z.any() }).passthrough();
type SyncContext = { supabase: SupabaseClient<Database>; userId?: string };
type Project = Pick<
  Database["public"]["Tables"]["implementation_projects"]["Row"],
  "id" | "code" | "core_property_id"
>;

export async function gate(ctx: SyncContext, resource: "reservations" | "owners" = "reservations") {
  const { data, error } = await ctx.supabase.rpc("has_admin_role", {
    roles:
      resource === "owners"
        ? ["super_admin", "admin"]
        : ["super_admin", "admin", "finance", "operations"],
  });
  if (error || data !== true) throw new Error("Acesso restrito à equipe autorizada.");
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

export function projectInReview(scope: ReviewScope, project: Project) {
  return isUnderReview(scope, {
    implementationId: project.id,
    corePropertyId: project.core_property_id,
  });
}

type Reservation = Database["public"]["Tables"]["payout_reservations"];
type Change =
  | { action: "insert"; patch: Reservation["Insert"] }
  | { action: "update"; id: string; patch: Reservation["Update"] }
  | { action: "remove"; id: string };

// A leitura inicial serve para pular trabalho. Antes de cada mutação, consultar
// novamente o banco e limitar a escrita à linha original da mesma ficha.
// O trigger decide eventuais corridas entre esta leitura e a escrita.
async function writeReservation(
  db: SyncContext["supabase"],
  project: Project,
  centralReservationId: string,
  change: Change,
) {
  const scope = await readReviewScope(db);
  if (projectInReview(scope, project)) return "project";
  if (
    isUnderReview(scope, {
      reservationId: change.action === "insert" ? null : change.id,
      centralReservationId,
    })
  )
    return "reservation";

  const table = db.from("payout_reservations");
  const mutation =
    change.action === "insert"
      ? table.insert(change.patch)
      : (change.action === "update" ? table.update(change.patch) : table.delete()).match({
          id: change.id,
          implementation_id: project.id,
          central_reservation_id: centralReservationId,
        });
  const { data, error } = await mutation.select("id").maybeSingle();
  if (isReviewError(error)) return "project";
  if (error || !data || (change.action !== "insert" && data.id !== change.id)) return "failed";
  return "written";
}

/** Importa (sem duplicar, por central_reservation_id) as reservas de um imóvel num mês; preserva valores ajustados manualmente. */
export async function syncProjectMonth(
  context: SyncContext,
  http: Awaited<ReturnType<typeof gate>>,
  proj: Project,
  month: string,
  cache?: Awaited<ReturnType<typeof listAll>>,
  options: { fresh?: boolean; scope?: ReviewScope } = {},
) {
  const data = { month };
  const totals = emptySyncTotals();
  const scope = options.scope ?? (await readReviewScope(context.supabase));
  const skipProject = () => {
    totals.skippedProjects.push(proj.code);
    return totals;
  };
  const skipReservation = () => {
    totals.skippedReservations++;
    totals.issues.push({
      code: proj.code,
      kind: "review",
      reason: "Reserva ignorada por vínculo em revisão.",
    });
  };
  if (projectInReview(scope, proj)) return skipProject();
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
  const candidates = rows.filter((r) => {
    if (!isUnderReview(scope, { reservationId: known.get(r.id)?.id, centralReservationId: r.id }))
      return true;
    skipReservation();
    return false;
  });
  const readings = await mapSyncPool(candidates, async (r) => {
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
      const result = await writeReservation(context.supabase, proj, r.id, {
        action: "update",
        id: savedRow.id,
        patch,
      });
      if (result === "project") return skipProject();
      if (result === "reservation") skipReservation();
      if (result === "failed") {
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
    if (!savedRow) {
      base["payout_flow"] = flow;
      base["created_by"] = context.userId;
    }
    const result = await writeReservation(
      context.supabase,
      proj,
      r.id,
      savedRow
        ? { action: "update", id: savedRow.id, patch: base }
        : { action: "insert", patch: base as Reservation["Insert"] },
    );
    if (result === "project") return skipProject();
    if (result === "reservation") skipReservation();
    else if (result === "failed") {
      totals.failed++;
      issue("write", "Falha ao gravar a reserva na ficha de origem. Confira este registro.");
    } else if (savedRow) totals.updated++;
    else totals.imported++;
  }
  // A remoção segue a mesma proteção das gravações, mesmo quando a reserva
  // deixa de constar no Guia ou no relatório de recebíveis.
  const [y = 0, m = 1] = data.month.split("-").map(Number);
  const next = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`;
  const valid = new Set(rows.filter((r) => !outsideFinance.has(r.id)).map((r) => r.id));
  for (const row of existing) {
    if (!row.central_reservation_id || row.checkin_date < `${month}-01` || row.checkin_date >= next)
      continue;
    if (valid.has(row.central_reservation_id)) continue;
    if (protectedRow(row)) {
      totals.protected++;
      continue;
    }
    if (row.manual_amounts?.length) {
      totals.kept++;
      continue;
    }
    const result = await writeReservation(context.supabase, proj, row.central_reservation_id, {
      action: "remove",
      id: row.id,
    });
    if (result === "project") return skipProject();
    if (result === "reservation") skipReservation();
    else if (result === "written") totals.removed++;
    else {
      totals.failed++;
      totals.issues.push({
        code: row.reservation_code ?? "Sem código",
        kind: "remove",
        reason: "Falha ao retirar reserva cancelada ou movida. Confira este registro.",
      });
    }
  }
  return totals;
}

export async function syncSelected(
  context: SyncContext,
  http: Awaited<ReturnType<typeof gate>>,
  implementationId: string,
  months: string[],
  fresh = false,
) {
  const { data: project, error } = await context.supabase
    .from("implementation_projects")
    .select("id, code, core_property_id")
    .eq("id", implementationId)
    .maybeSingle();
  if (error || !project) throw new Error("Ficha não encontrada.");
  const total = emptySyncTotals();
  const scope = await readReviewScope(context.supabase);
  if (projectInReview(scope, project)) {
    total.skippedProjects.push(project.code);
    return { ok: false as const, reason: "under_review" as const, ...total };
  }
  if (!project.core_property_id)
    return { ok: false as const, reason: "not_linked" as const, ...total };

  const all = await listAll(http, "reservations", { property_id: project.core_property_id });
  for (const month of months) {
    const result = await syncProjectMonth(context, http, project, month, all, { fresh, scope });
    addSyncTotals(total, result);
    if (result.skippedProjects.length)
      return { ok: false as const, reason: "under_review" as const, ...total };
  }
  return { ok: true as const, reason: null, ...total };
}

export async function runUpcomingSync(
  context: SyncContext,
  http: Awaited<ReturnType<typeof gate>>,
  today: string,
  months: number,
) {
  const { data: projects, error } = await context.supabase
    .from("implementation_projects")
    .select("id, code, core_property_id")
    .eq("operational_status", "operacao")
    .not("core_property_id", "is", null);
  if (error) throw new Error("Não foi possível ler os imóveis.");
  const total = { ...emptySyncTotals(), properties: 0, failedProperties: 0 };
  const scope = await readReviewScope(context.supabase);
  for (const proj of projects ?? []) {
    if (projectInReview(scope, proj)) {
      total.skippedProjects.push(proj.code);
      continue;
    }
    try {
      if (!proj.core_property_id) throw new Error("Imóvel sem vínculo.");
      const all = await listAll(http, "reservations", { property_id: proj.core_property_id });
      for (const month of monthsFrom(today, months)) {
        const result = await syncProjectMonth(context, http, proj, month, all, { scope });
        addSyncTotals(total, result);
        if (result.skippedProjects.length) break;
      }
      if (!total.skippedProjects.includes(proj.code)) total.properties++;
    } catch {
      total.failed++;
      total.failedProperties++;
    }
  }
  return total;
}
