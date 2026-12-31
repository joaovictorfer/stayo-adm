import { readPortfolioPages } from "../api/portfolio-pages";
import { channelOf } from "./payout-channel";
import { payoutLinkMatches } from "../payout-catalog";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Database,
  Enums,
  Tables,
  TablesInsert,
  TablesUpdate,
} from "@/integrations/supabase/types";
import { readFinanceContract, type AdmField } from "./finance-contract";
import {
  FINANCE_RECEIVABLE_PATH,
  hasCurrentFinanceContract,
  writeFinanceContractMarker,
} from "../finance-contract-version";
import {
  CENTRAL_CANCELLED_OR_BLOCKED,
  isCentralCancelledOrBlocked,
  isPayoutUnavailable,
  RECEIVABLE_UNAVAILABLE,
} from "../payout-statement";
import { identityPendingMarkers } from "../payout-identity";
import { readStatementIdentity } from "./statement-identity";
import { createCentralHttp } from "./http.server";
import {
  addSyncTotals,
  emptySyncTotals,
  mapSyncPool,
  monthsFrom,
  validateSyncPage,
  validateReservationList,
  type SyncIssue,
} from "./sync-support";

const loose = z.object({ data: z.unknown() }).passthrough();

type SyncContext = {
  supabase: Pick<SupabaseClient<Database>, "from">;
  userId?: string;
};
type SyncHttp = Pick<ReturnType<typeof createCentralHttp>, "get">;
type ListHttp = {
  get(
    path: string,
    schema: typeof loose,
    params: Record<string, string>,
  ): Promise<{
    ok: boolean;
    data?: { data?: unknown };
  }>;
};
type AmountField = AdmField | "owner_direct";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
const asFields = (value: unknown) => (isObject(value) ? value : undefined);

// Somente relações novas nas migrations 0116–0118. Não tratar falhas de
// acesso, conectividade ou uma dependência interna da consulta como ausência.
export function missingPayoutTable(
  error: unknown,
  table:
    | "payout_flow_confirmations"
    | "payout_receipt_revisions"
    | "payout_sync_runs"
    | "payout_sync_enrollments",
) {
  if (!isObject(error)) return false;
  const message = error["message"];
  if (error["code"] === "42P01")
    return (
      message === `relation "public.${table}" does not exist` ||
      message === `relation "${table}" does not exist`
    );
  return (
    error["code"] === "PGRST205" &&
    message === `Could not find the table 'public.${table}' in the schema cache`
  );
}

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

export async function listAll(
  http: ListHttp,
  resource: "reservations" | "owners" | "properties" | "receivables",
  extra: Record<string, string> = {},
) {
  const items: ReturnType<typeof validateSyncPage>["items"] = [];
  const seenIds = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < 20; page++) {
    const res = await http.get(
      resource === "receivables" ? FINANCE_RECEIVABLE_PATH : `/admin/${resource}`,
      loose,
      {
        limit: "100",
        ...(resource === "reservations" ? { include_blocks: "true" } : {}),
        ...extra,
        ...(cursor ? { cursor } : {}),
      },
    );
    if (!res.ok)
      throw new Error(
        "Não foi possível consultar a lista do STAYO APP. Os registros anteriores foram preservados.",
      );
    const validated = validateSyncPage(res.data?.data, seenIds, seenCursors);
    items.push(...validated.items);
    cursor = validated.cursor;
    if (!cursor) return items;
  }
  throw new Error(
    "A lista excedeu o limite de páginas; a atualização foi interrompida sem remover registros.",
  );
}

// Uma adesão passada não autoriza sincronizar uma ficha que saiu da carteira.
export function canSyncPayoutProject(status: string) {
  return !!status && !["pausado", "cancelado", "nao_convertido"].includes(status);
}

export async function checkPayoutLink(
  http: SyncHttp,
  project: Parameters<typeof payoutLinkMatches>[0],
) {
  if (!project.core_property_id) throw new Error("Imóvel sem vínculo.");
  const result = await http.get("/admin/properties/" + project.core_property_id, loose);
  if (!result.ok || !payoutLinkMatches(project, result.data.data))
    throw new Error(
      "Não foi possível confirmar o vínculo do imóvel no APP. Confira a ficha antes de importar.",
    );
}

// O detalhe e a projeção mensal usam o mesmo contrato de recebíveis.
// Um ID coincidente sozinho não valida uma mudança de período ou unidade.
function sameReceivable(
  detail: Record<string, unknown> | null | undefined,
  booking: {
    id: string;
    property_id: string;
    checkin_date: string;
    checkout_date: string;
    status: string;
    channel?: string | null | undefined;
  },
) {
  const values = asFields(detail?.["values"]);
  const amounts = [
    values?.["gross"],
    values?.["cleaning"],
    values?.["channel_commission"],
    asFields(detail?.["direct_payout"])?.["owner_received_direct"],
  ];
  for (const amount of amounts) {
    if (amount == null) continue;
    const m = asFields(amount);
    if (!m || (m["currency"] !== undefined && m["currency"] !== "BRL")) return false;
    const value = m["cents"];
    if (value != null && (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0))
      return false;
  }
  const stay = asFields(detail?.["stay"]);
  const channel = detail?.["channel"];
  return (
    detail?.["id"] === booking.id &&
    detail["reservation_id"] === booking.id &&
    (detail["property_id"] === undefined || detail["property_id"] === booking.property_id) &&
    asFields(detail["property"])?.["id"] === booking.property_id &&
    stay?.["checkin_date"] === booking.checkin_date &&
    stay["checkout_date"] === booking.checkout_date &&
    detail["currency"] === "BRL" &&
    detail["reservation_status"] === booking.status &&
    detail["financial_status"] !== "cancelled" &&
    (typeof channel === "string" && booking.channel
      ? channelOf(channel) === channelOf(booking.channel) &&
        (channelOf(channel) !== "outro" ||
          channel.trim().toLowerCase() === booking.channel.trim().toLowerCase())
      : channel === null && !booking.channel)
  );
}

const cents = (amount: unknown) => {
  const value = asFields(amount)?.["cents"];
  return typeof value === "number" && value >= 0 ? value : null;
};

function endOfMonth(month: string) {
  const date = new Date(
    z
      .string()
      .date()
      .parse(month + "-01") + "T00:00:00Z",
  );
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return date.toISOString().slice(0, 10);
}

async function readFinanceWindow(http: SyncHttp, from: string, to: string, property?: string) {
  const records = await listAll(http, "receivables", {
    from,
    to,
    date_basis: "checkin",
    projection: "minimal",
    ...(property ? { property_id: property } : {}),
  });
  return new Map<string, unknown>(records.map((rec) => [rec.id, rec]));
}

type BookingRef = { id: string; checkin_date: string; checkout_date: string; status: string };
const holderBatch = z.object({
  kind: z.literal("statement_holders_v1"),
  items: z
    .array(
      z.object({
        reservation: z.object({
          id: z.string().uuid(),
          checkin_date: z.string().date(),
          checkout_date: z.string().date(),
          reservation_status: z.string(),
        }),
        property: z.object({ id: z.string().uuid() }),
        titular_guest: z.record(z.string(), z.unknown()),
      }),
    )
    .max(32),
});
// Projeção privada da mesma identidade v1. A ausência de um elemento ou a
// troca de imóvel invalida a leitura inteira antes de qualquer escrita.
async function readHolderBatch(http: SyncHttp, property: string, bookings: BookingRef[]) {
  const statements = new Map<string, unknown>();
  for (let i = 0; i < bookings.length; i += 32) {
    const part = bookings.slice(i, i + 32);
    const response = await http.get("/admin/reservations", loose, {
      property_id: property,
      statement_ids: part.map((r) => r.id).join(","),
    });
    if (!response.ok) throw new Error("Falha na conferência dos titulares. Tente novamente.");
    const payload = asFields(response.data.data);
    // Guia anterior à projeção: usa os demonstrativos individuais, sem
    // interpretar a lista de reservas como fonte de documentos.
    if (payload?.["kind"] === undefined && Array.isArray(payload?.["items"]) && payload?.["page"])
      return new Map<string, unknown>();
    const batch = holderBatch.safeParse(payload);
    const invalid = () =>
      new Error("Vínculo dos titulares mudou. Atualize as reservas antes de continuar.");
    if (!batch.success || batch.data.items.length !== part.length) throw invalid();
    for (const item of batch.data.items) {
      const stay = item.reservation;
      const booking = part.find((r) => r.id === stay.id);
      if (
        !booking ||
        statements.has(stay.id) ||
        property !== item.property.id ||
        booking.checkin_date !== stay.checkin_date ||
        booking.checkout_date !== stay.checkout_date ||
        booking.status !== stay.reservation_status
      )
        throw invalid();
      statements.set(stay.id, item);
    }
  }
  return statements;
}

/** Importa (sem duplicar, por central_reservation_id) as reservas de um imóvel num mês; preserva valores ajustados manualmente. */
export async function syncProjectMonth(
  context: SyncContext,
  http: SyncHttp,
  proj: { id: string; core_property_id: string | null },
  month: string,
  cache?: unknown[],
  options: {
    fresh?: boolean;
    reconcileFinished?: boolean;
    financeById?: ReadonlyMap<string, unknown>;
    onlyPending?: boolean;
  } = {},
) {
  const totals = emptySyncTotals();
  if (!proj.core_property_id) throw new Error("Vínculo do imóvel indisponível.");
  const { data: cond, error: condError } = await context.supabase
    .from("implementation_contract_conditions")
    .select("payout_mode")
    .eq("implementation_id", proj.id)
    .limit(1)
    .maybeSingle();
  if (condError)
    throw new Error(
      "Não foi possível ler a configuração de repasse; nenhum registro foi alterado.",
    );
  const auto = cond?.payout_mode === "platform_auto";
  const all: unknown[] =
    cache ??
    (await listAll(http, "reservations", {
      property_id: proj.core_property_id,
      checkin_from: month + "-01",
      checkin_to: endOfMonth(month),
    }));
  validateReservationList(all, proj.core_property_id);
  const candidates = all.filter(
    (r) =>
      r.property_id === proj.core_property_id &&
      !r.is_block &&
      r.status !== "cancelled" &&
      String(r.checkin_date).startsWith(month),
  );

  // Read all linked rows first: a moved reservation may belong to a settled competence.
  // O limite do servidor pode ser menor do que o solicitado. Um recorte não prova ausência.
  const history = async <T>(
    query: PromiseLike<{ data: T[] | null; count: number | null; error: unknown }>,
  ) => {
    const { data, count, error } = await query;
    if (error || !Array.isArray(data) || count !== data.length || count > 1000)
      throw new Error(
        "Não foi possível conferir o histórico completo; nenhum registro foi alterado.",
      );
    return data;
  };
  const readTransfers = () =>
    history(
      context.supabase
        .from("payout_transfers")
        .select("competence", { count: "exact" })
        .eq("implementation_id", proj.id)
        .limit(1001),
    );
  const [existing, transfers, tasks] = await Promise.all([
    history(
      context.supabase
        .from("payout_reservations")
        .select("*", { count: "exact" })
        .eq("implementation_id", proj.id)
        .limit(1001),
    ),
    readTransfers(),
    history(
      context.supabase
        .from("op_tasks")
        .select("payout_reservation_id,status,completed_at", { count: "exact" })
        .eq("implementation_id", proj.id)
        .limit(1001),
    ),
  ]);
  const known = new Map(existing.map((row) => [row.central_reservation_id, row]));
  // A recuperação da competência anterior não cria, desloca nem exclui estadias.
  const rows = options.onlyPending
    ? candidates.filter((r) => {
        const saved = known.get(r.id);
        return (
          saved?.checkin_date === r.checkin_date &&
          saved.checkout_date === r.checkout_date &&
          saved.channel === channelOf(r.channel) &&
          saved.missing_amounts?.some((k) => k !== CENTRAL_CANCELLED_OR_BLOCKED)
        );
      })
    : candidates;
  totals.found = rows.length;
  const paidMonths = new Set(transfers.map((t) => t.competence));
  const startedIds = new Set(
    tasks.filter((t) => t.status === "em_andamento").map((t) => t.payout_reservation_id),
  );
  const doneIds = new Set(
    tasks
      .filter((t) => t.completed_at || /conclu|cancel|feito|done/i.test(t.status))
      .map((t) => t.payout_reservation_id),
  );
  const hasDirectReceipt = (row: Tables<"payout_reservations">) =>
    row.payout_flow === "platform_auto" &&
    row.owner_direct_cents > 0 &&
    !row.missing_amounts?.some((key: string) => ["owner_direct", "payout_pending"].includes(key));
  const hasProtectedHistory = (row: Tables<"payout_reservations">) =>
    doneIds.has(row.id) || hasDirectReceipt(row);
  const rowScope = (row: Tables<"payout_reservations">) => ({
    id: row.id,
    implementation_id: proj.id,
    central_reservation_id: row.central_reservation_id,
    checkin_date: row.checkin_date,
    ...(row.updated_at ? { updated_at: row.updated_at } : {}),
  });
  const updateChanged = async (
    row: Tables<"payout_reservations">,
    patch: TablesUpdate<"payout_reservations">,
  ) => {
    const changed = Object.entries(patch).some(
      ([key, value]) => JSON.stringify(row[key as keyof typeof row]) !== JSON.stringify(value),
    );
    if (!changed) return "unchanged";
    // Mesmo regravar a mesma data dispara a rotina de limpeza do banco.
    const changes = { ...patch };
    delete changes.implementation_id;
    delete changes.central_reservation_id;
    if (changes.checkout_date === row.checkout_date) delete changes.checkout_date;
    const { error } = await context.supabase
      .from("payout_reservations")
      .update({ ...changes, updated_at: new Date().toISOString() })
      .match(rowScope(row))
      .select("id")
      .single();
    return error ? "failed" : "updated";
  };
  // Protect the whole paid competence, including new arrivals, to keep its recorded statement immutable.
  if (paidMonths.has(month)) {
    totals.protected = rows.length;
    return totals;
  }
  // A unicidade global no banco ainda cobre a corrida entre esta checagem e o insert.
  const missing = rows.filter((r) => !known.has(r.id));
  const elsewhere = new Set<string>();
  for (let i = 0; i < missing.length; i += 60) {
    const links = await history(
      context.supabase
        .from("payout_reservations")
        .select("central_reservation_id", { count: "exact" })
        .in(
          "central_reservation_id",
          missing.slice(i, i + 60).map((r) => r.id),
        )
        .limit(1001),
    );
    for (const link of links)
      if (link.central_reservation_id) elsewhere.add(link.central_reservation_id);
  }
  for (const r of missing)
    if (elsewhere.has(r.id)) {
      totals.failed++;
      totals.preserved++;
      totals.issues.push({
        kind: "write",
        code: r.reservation_code ?? "Sem código",
        reason: "Reserva já vinculada no ADM. Confira a troca de imóvel antes de importar.",
      });
    }
  const eligible = rows.filter((r) => !elsewhere.has(r.id));
  const readable = eligible.filter((r) => {
    const saved = known.get(r.id);
    if (!saved) return true;
    if (paidMonths.has(saved.checkin_date.slice(0, 7))) return false;
    return (
      !(doneIds.has(saved.id) || startedIds.has(saved.id)) ||
      (saved.checkin_date === r.checkin_date &&
        saved.checkout_date === r.checkout_date &&
        saved.channel === channelOf(r.channel))
    );
  });
  const needsFinance = readable.filter((r) => {
    const saved = known.get(r.id);
    return (
      !saved ||
      options.fresh ||
      isPayoutUnavailable(saved) ||
      (!hasDirectReceipt(saved) && (!doneIds.has(saved.id) || options.reconcileFinished))
    );
  });
  const financeById =
    options.financeById ??
    (needsFinance.length > 1
      ? await readFinanceWindow(http, month + "-01", endOfMonth(month), proj.core_property_id)
      : undefined);
  // Só troca o demonstrativo integral pela projeção de identidade quando já
  // existe um recebível v1.2 da mesma estadia. Não generalizar ausências.
  const canBatch = readable.filter((r) => {
    const detail = asFields(financeById?.get(r.id));
    return sameReceivable(detail, r) && !!readFinanceContract(detail);
  });
  const statements =
    canBatch.length > 1
      ? await readHolderBatch(http, proj.core_property_id, canBatch)
      : new Map<string, unknown>();
  const statement = (id: string) =>
    statements.has(id)
      ? Promise.resolve({ ok: true as const, data: { data: statements.get(id) } })
      : http.get(`/admin/reservations/${id}/statement`, loose);
  const readings = await mapSyncPool(eligible, async (r) => {
    const saved = known.get(r.id);
    // Uma reserva movida de competência paga também preserva a identidade histórica.
    if (saved && paidMonths.has(String(saved.checkin_date).slice(0, 7)))
      return { r, protected: true as const, st: null, saved: null };
    // Conferência manual pode atualizar o financeiro após a limpeza, sem mudar os
    // dados usados pela rotina ou tocar pagamentos diretos já reconhecidos.
    const lockedTask = !!saved && (doneIds.has(saved.id) || startedIds.has(saved.id));
    const movedTask =
      lockedTask &&
      saved &&
      (saved.checkin_date !== r.checkin_date ||
        saved.checkout_date !== r.checkout_date ||
        saved.channel !== channelOf(r.channel));
    if (movedTask) {
      totals.failed++;
      totals.issues.push({
        kind: "write",
        code: r.reservation_code ?? "Sem código",
        reason: "Datas ou canal mudaram com rotina em andamento ou concluída. Confira o histórico.",
      });
      return { r, protected: true as const, st: null, saved };
    }
    if (
      saved &&
      (hasDirectReceipt(saved) || (doneIds.has(saved.id) && !options.reconcileFinished)) &&
      !options.fresh &&
      !isPayoutUnavailable(saved)
    )
      return {
        r,
        protected: true as const,
        saved,
        st: await statement(r.id),
      };
    const [st, financeResult] = await Promise.all([
      statement(r.id),
      financeById?.has(r.id)
        ? Promise.resolve({ ok: true as const, data: { data: financeById.get(r.id) } })
        : http.get(`${FINANCE_RECEIVABLE_PATH}/${r.id}`, loose),
    ]);
    return { r, protected: false as const, st, financeResult };
  });
  // As chamadas ao APP podem demorar. Revalidar a competência e a origem das
  // reservas movidas antes da primeira escrita. A transação final ainda cabe ao banco.
  const active = new Set(rows.map((r) => r.id));
  const inactive = options.onlyPending
    ? []
    : existing.filter(
        (row) =>
          row.central_reservation_id &&
          row.checkin_date.startsWith(month) &&
          !active.has(row.central_reservation_id),
      );
  // Mesmo um item estornado mantém sua referência histórica. Uma reserva
  // cancelada com histórico precisa de conciliação em vez de exclusão.
  const adjustedIds = new Set<string>();
  let receiptHistoryAvailable = true;
  if (inactive.length) {
    for (const table of ["payout_closing_items", "payout_receipt_revisions"] as const) {
      // Para o job o único campo autorizado do histórico de recebimentos é reservation_id.
      for (let i = 0; i < inactive.length; i += 60) {
        const result = await (context.supabase as Pick<SupabaseClient, "from">)
          .from(table)
          .select("reservation_id", { count: "exact" })
          .in(
            "reservation_id",
            inactive.slice(i, i + 60).map((r) => r.id),
          )
          .limit(1001);
        if (
          table === "payout_receipt_revisions" &&
          i === 0 &&
          missingPayoutTable(result.error, table)
        ) {
          // Não é possível descartar um vínculo histórico. Manter a reserva
          // local e sinalizar o cancelamento, sem apagar a rotina associada.
          receiptHistoryAvailable = false;
          break;
        }
        const references = await history<{ reservation_id: string | null }>(
          Promise.resolve(result),
        );
        for (const ref of references) if (ref.reservation_id) adjustedIds.add(ref.reservation_id);
      }
    }
  }
  // A 0114 concede explicitamente ao serviço acesso à tabela para
  // ler as revisões. Traga só os metadados, sem observações ou valores, e
  // decida pelo último estado de cada item, inclusive se tiver sido anulado.
  const readComplements = async () => {
    const ids = readings.flatMap(({ r, protected: locked }) => {
      const saved = known.get(r.id);
      return !locked && saved ? [saved.id] : [];
    });
    type Revision = {
      reservation_id: string | null;
      item_id: string;
      revision: number;
      kind: string;
      voided: boolean;
    };
    const latest = new Map<string, Revision>();
    for (let i = 0; i < ids.length; i += 60) {
      const items = await history<Revision>(
        context.supabase
          .from("payout_closing_items")
          .select("reservation_id,item_id,revision,kind,voided", { count: "exact" })
          .in("reservation_id", ids.slice(i, i + 60))
          .limit(1001),
      );
      for (const item of items)
        if (item.revision > (latest.get(item.item_id)?.revision ?? 0))
          latest.set(item.item_id, item);
    }
    const linked = new Set<string>();
    for (const item of latest.values())
      if (!item.voided && item.reservation_id && ["extension", "extra"].includes(item.kind))
        linked.add(item.reservation_id);
    return linked;
  };
  let complements = new Set<string>();
  if (inactive.length || readings.some((reading) => reading.st !== null || reading.saved)) {
    const affectedMonths = new Set([month]);
    for (const { r } of readings) {
      const saved = known.get(r.id);
      if (saved) affectedMonths.add(saved.checkin_date.slice(0, 7));
    }
    const [latest, linked] = await Promise.all([readTransfers(), readComplements()]);
    complements = linked;
    if (latest.some((t) => affectedMonths.has(t.competence) && !paidMonths.has(t.competence)))
      throw new Error(
        "Um repasse foi registrado durante a consulta. Nenhuma reserva foi alterada.",
      );
  }
  for (const reading of readings) {
    const { r } = reading;
    const issue = (kind: SyncIssue["kind"], reason: string) =>
      totals.issues.push({
        code: r.reservation_code ?? r.external_reservation_id ?? "Sem código",
        kind,
        reason,
      });
    const savedRow = known.get(r.id);
    if (reading.protected) totals.protected++;
    if (reading.st === null) {
      // Mês pago fica intocado. Na rotina movida só registrar o bloqueio,
      // após a releitura dos pagamentos e com a versão da linha original.
      const moved = reading.saved;
      if (!moved || isCentralCancelledOrBlocked(moved)) continue;
      totals.preserved++;
      issue("identity", "Confira o titular após reconciliar as datas ou o canal da reserva.");
      if (
        (await updateChanged(moved, {
          missing_amounts: identityPendingMarkers(moved.missing_amounts, false),
        })) === "failed"
      )
        issue("write", "Falha ao registrar a pendência do titular na reserva alterada.");
      continue;
    }
    const identity = readStatementIdentity(reading.st.ok ? reading.st.data.data : null, {
      reservationId: r.id,
      propertyId: proj.core_property_id,
      checkinStatus: r.web_checkin_status,
      stay: r,
      stored: savedRow,
    });
    if (!identity.complete) issue("identity", identity.reason);
    // Uma divergência financeira não pode impedir a conferência do titular.
    // Atualizar só o conjunto inteiro ou sua pendência, sem tocar nos valores.
    const reconcileIdentity = async (row: Tables<"payout_reservations">, marker?: string) => {
      if (isCentralCancelledOrBlocked(row)) return "unchanged";
      const sameStay =
        row.checkin_date === r.checkin_date &&
        row.checkout_date === r.checkout_date &&
        row.channel === channelOf(r.channel);
      if (!sameStay) {
        issue("identity", "Confira o titular após reconciliar as datas ou o canal da reserva.");
        if (reading.protected && identity.complete) totals.preserved++;
      }
      const replace =
        sameStay &&
        identity.complete &&
        Object.entries(identity.values).some(
          ([key, value]) => row[key as keyof typeof row] !== value,
        );
      const markers = [...(row.missing_amounts ?? []), ...(marker ? [marker] : [])];
      const patch = {
        ...(replace && identity.complete ? identity.values : {}),
        missing_amounts: identityPendingMarkers(markers, sameStay && identity.complete),
      };
      const result = await updateChanged(row, patch);
      if (replace && result === "updated") totals.updated++;
      return result;
    };
    if (reading.protected) {
      if (!reading.st.ok) {
        totals.failed++;
        issue("statement", "Titular não consultado. Nome e documento anteriores preservados.");
      }
      if (!identity.complete) totals.preserved++;
      if ((await reconcileIdentity(reading.saved)) === "failed") {
        totals.failed++;
        issue(
          "write",
          "Falha ao salvar a identidade do registro protegido. Confira este registro.",
        );
      }
      continue;
    }
    const { st, financeResult } = reading;
    if (!st.ok)
      issue("statement", "Titular não consultado; nome e documento anteriores preservados.");
    const missingReceivable = !financeResult.ok && financeResult.kind === "not_found";
    if (missingReceivable)
      issue(
        "finance",
        "Recebível indisponível (404). Estadia fora do cálculo do repasse até nova conferência.",
      );
    else if (!financeResult.ok)
      issue(
        "finance",
        `Consulta financeira falhou (${financeResult.kind}); valores anteriores preservados quando existentes.`,
      );
    if (!st.ok || !financeResult.ok) totals.failed++;
    // An observation from a different stay must never fill an absent fee, even with origin=real.
    const statement = st.ok ? asFields(st.data.data) : null;
    const linked =
      asFields(statement?.["reservation"])?.["id"] === r.id &&
      asFields(statement?.["property"])?.["id"] === proj.core_property_id;
    const fin = linked ? asFields(statement?.["finance"]) : null;
    const has = fin && fin["status"] !== "unavailable";
    // Reimportação do zero: com as duas leituras válidas, nenhum valor anterior é reaproveitado (mantém só o id, para não soltar rotinas e checklists).
    const detail = financeResult.ok ? asFields(financeResult.data.data) : null;
    const matches = sameReceivable(detail, r);
    const readingContract = matches ? readFinanceContract(detail) : null;
    const wasUnavailable = savedRow?.missing_amounts?.includes(RECEIVABLE_UNAVAILABLE);
    // Um 404 não distingue ausência do recebível de falha na rota. Uma resposta
    // incompleta ou divergente posterior não reabilita a linha nem zera valores.
    const unavailable =
      missingReceivable ||
      (wasUnavailable && (!readingContract || readingContract.markers.length > 0));
    const contract = unavailable ? null : readingContract;
    const existingRow =
      options.fresh && st.ok && contract && !contract.markers.length ? undefined : savedRow;
    const base: Omit<TablesInsert<"payout_reservations">, "guest_name"> & { guest_name?: string } =
      {
        implementation_id: proj.id,
        central_reservation_id: r.id,
        channel: channelOf(r.channel),
        reservation_code: r.reservation_code ?? r.external_reservation_id ?? null,
        checkin_date: r.checkin_date,
        checkout_date: r.checkout_date,
      };
    if (identity.complete) Object.assign(base, identity.values);
    else if (!savedRow) Object.assign(base, { guest_cpf: null, guest_document: null });
    const missing: string[] = [];
    const manual: string[] = savedRow?.manual_amounts ?? [];
    // O STAYO APP é a fonte de quem recebeu: pagamento direto informado define a modalidade da reserva.
    const unconfirmedFlow =
      contract &&
      detail?.["payout_mode"] === "unknown" &&
      contract.payoutStatus === "not_applicable";
    if (unconfirmedFlow && savedRow?.payout_flow === "platform_auto") {
      totals.failed++;
      totals.preserved++;
      if ((await reconcileIdentity(savedRow)) === "failed")
        issue("write", "Não foi possível registrar a conferência do titular.");
      issue("flow", "O App não confirmou quem recebeu. O repasse direto anterior foi preservado.");
      continue;
    }
    const appFlow =
      contract && base["channel"] === "airbnb"
        ? ["confirmed", "pending_confirmation"].includes(contract.payoutStatus ?? "")
          ? "platform_auto"
          : contract.payoutStatus === "not_applicable"
            ? "stayo"
            : null
        : null;
    // Só reativar o histórico cancelado com reserva, titular e recebível
    // conciliados. Uma falha ou divergência não pode apagar o aviso nem
    // desfazer um pagamento direto confirmado, inclusive na carga fresh.
    if (
      savedRow &&
      isCentralCancelledOrBlocked(savedRow) &&
      (!identity.complete ||
        !contract ||
        contract.markers.length > 0 ||
        detail?.["financial_completeness"] !== "complete" ||
        (hasDirectReceipt(savedRow) &&
          (appFlow !== "platform_auto" ||
            contract.ownerReceivedDirect !== savedRow.owner_direct_cents)))
    ) {
      if (st.ok && financeResult.ok) totals.failed++;
      totals.preserved++;
      issue("finance", "Reativação pendente de conciliação. Histórico preservado fora do cálculo.");
      continue;
    }
    // Reimportar valores não autoriza transformar um pagamento direto
    // confirmado numa segunda obrigação da STAYO.
    if (
      savedRow &&
      hasDirectReceipt(savedRow) &&
      (!savedRow.missing_amounts?.includes("legacy_unreconciled") ||
        manual.includes("owner_direct")) &&
      contract &&
      (appFlow !== "platform_auto" || contract.ownerReceivedDirect !== savedRow.owner_direct_cents)
    ) {
      const review = await reconcileIdentity(savedRow, "payout_flow_pending");
      totals.failed++;
      totals.preserved++;
      if (review === "failed")
        issue("write", "Não foi possível registrar a divergência do pagamento direto.");
      else
        issue(
          "flow",
          "O App diverge do pagamento direto já confirmado. Concilie antes do fechamento.",
        );
      continue;
    }
    const flow =
      appFlow ??
      existingRow?.payout_flow ??
      (auto && base["channel"] === "airbnb" ? "platform_auto" : "stayo");
    if (appFlow) base["payout_flow"] = appFlow;
    if (savedRow && !existingRow) {
      base["payout_flow"] = flow;
      if (flow !== "platform_auto") base["owner_direct_cents"] = 0;
    }
    const malformedContract = financeResult.ok && !contract;
    if (malformedContract) {
      totals.failed++;
      issue(
        "finance",
        "Recebível incompleto ou divergente. Confira os valores anteriores antes do fechamento.",
      );
    }
    const canUseLegacy =
      !unavailable && !financeResult.ok && !hasCurrentFinanceContract(existingRow);
    const setKnown = (key: AmountField, value: number | null) => {
      if (value !== null) base[`${key}_cents`] = value;
      else if (!existingRow) base[`${key}_cents`] = 0;
      // Campo desconhecido preserva o último valor, mas o marcador mantém o saldo preliminar.
    };
    if (unavailable) {
      // A linha e seu ID alimentam Agenda, preparação e limpeza. Os valores
      // anteriores (inclusive manuais) permanecem intocados.
      base["missing_amounts"] = [
        ...new Set([...(savedRow?.missing_amounts ?? []), RECEIVABLE_UNAVAILABLE]),
      ];
    } else if (contract) {
      missing.push(...contract.markers);
      // Recebível sem bruto/taxa, mas o App já tem o valor real lido do canal: usa esse valor em vez de "Não informado".
      const obs =
        asFields(detail?.["channel_observation"]) ?? asFields(fin?.["channel_observation"]);
      let observed = false;
      for (const key of ["gross", "cleaning", "platform_fee"] as const) {
        let v = contract.values[key] ?? null;
        // O financeiro já inclui enxoval. Uma limpeza isolada do canal
        // não pode substituir o total ou ser somada outra vez ao armazenado.
        const o = asFields(obs?.[key === "cleaning" ? "cleaning_and_linen" : key]);
        const observedCents = cents(o);
        if (
          v === null &&
          o?.["origin"] === "real" &&
          observedCents !== null &&
          Number.isInteger(observedCents) &&
          !missing.includes(`classify:${key}`)
        ) {
          v = observedCents;
          observed = true;
          const i = missing.indexOf(key);
          if (i >= 0) missing.splice(i, 1);
        }
        setKnown(key, v);
      }
      if (observed)
        issue(
          "finance",
          "Bruto/taxa ainda não conciliados no financeiro do App; usado o valor real informado pelo canal.",
        );
      if (flow === "platform_auto") setKnown("owner_direct", contract.ownerReceivedDirect);
      base["notes"] = writeFinanceContractMarker(savedRow?.notes, true);
      base["missing_amounts"] = missing;
    } else if (malformedContract) {
      // HTTP 200 divergente é inconsistência; nunca recai no legado nem apaga valores existentes.
      missing.push(...new Set([...(savedRow?.missing_amounts ?? []), "inconsistent"]));
      if (!existingRow)
        for (const k of ["gross", "cleaning", "platform_fee", "owner_direct"] as const)
          base[`${k}_cents`] = 0;
      base["missing_amounts"] = missing;
    } else if (canUseLegacy) {
      // Compatibilidade documentada até o App publicar/liberar finance:read.
      const pick = (key: AmountField, m: unknown) => {
        const v = has ? cents(m) : null;
        if (v === null) missing.push(key);
        return v ?? null;
      };
      setKnown("gross", pick("gross", fin?.["gross"]));
      setKnown("cleaning", pick("cleaning", fin?.["cleaning"]));
      setKnown("platform_fee", pick("platform_fee", fin?.["platform_fee"]));
      if (flow === "platform_auto") {
        const owner = asFields(asFields(fin?.["payout"])?.["owner_payout"]);
        setKnown(
          "owner_direct",
          pick(
            "owner_direct",
            owner?.["origin"] !== "estimated" && owner?.["reliability"] === "confirmed"
              ? owner
              : null,
          ),
        );
      }
      missing.push("legacy_unreconciled");
      base["notes"] = writeFinanceContractMarker(savedRow?.notes, false);
      base["missing_amounts"] = missing;
      totals.legacy++;
    }
    // Falha de consulta ou indisponibilidade após uma leitura v1.2 preserva todos os valores.
    if (
      !unavailable &&
      ((!st.ok && existingRow && !contract) || (!contract && !malformedContract && !canUseLegacy))
    ) {
      for (const k of [
        "gross_cents",
        "cleaning_cents",
        "platform_fee_cents",
        "owner_direct_cents",
        "missing_amounts",
        "notes",
      ] as const)
        delete base[k];
    }
    // Uma falha não transforma um saldo antes confirmado em nova quitação.
    if (!financeResult.ok && !unavailable && savedRow && hasCurrentFinanceContract(savedRow)) {
      const pending: string[] = savedRow.missing_amounts ?? [];
      base["missing_amounts"] = pending.some((key) => key !== "identity_pending")
        ? pending
        : [...pending, "inconsistent"];
    }
    for (const k of manual) {
      Reflect.deleteProperty(base, `${k}_cents`);
      const i = missing.indexOf(k);
      if (i >= 0) missing.splice(i, 1);
      if (
        (k === "cleaning" || k === "platform_fee") &&
        contract &&
        !contract.inconsistencies.length
      ) {
        const flag = missing.indexOf("classify:" + k);
        if (flag >= 0) missing.splice(flag, 1);
      }
    }
    // Sem classificação do App, a reserva Airbnb segue pendente de confirmação de quem recebeu.
    // "not_applicable" também pode significar que o canal não informou a
    // modalidade. A confirmação por versão é conferida em payout-audit, não
    // registrada aqui como uma baixa ou um bloqueio persistente.
    if (unconfirmedFlow)
      issue("flow", "O App não confirmou quem recebeu. Confira o extrato no fechamento.");
    const flowUnknown = !appFlow && !cond?.payout_mode && base["channel"] === "airbnb";
    if (flowUnknown)
      issue("flow", "STAYO APP ainda não informou quem recebeu; modalidade mantida para revisão.");
    const pendingBase: string[] = base["missing_amounts"] ?? existingRow?.missing_amounts ?? [];
    if (flowUnknown)
      base["missing_amounts"] = [...new Set([...pendingBase, "payout_flow_pending"])];
    else if (unconfirmedFlow && savedRow?.missing_amounts?.includes("payout_flow_pending"))
      base["missing_amounts"] = [...new Set([...pendingBase, "payout_flow_pending"])];
    else if (appFlow)
      base["missing_amounts"] = pendingBase.filter((k) => k !== "payout_flow_pending");
    // Por último: nenhum caminho financeiro/manual pode apagar a pendência de identidade.
    base["missing_amounts"] = identityPendingMarkers(
      base["missing_amounts"] ?? savedRow?.missing_amounts,
      identity.complete,
    );
    if (
      ((!financeResult.ok || !st.ok || malformedContract) && existingRow) ||
      (!identity.complete && savedRow)
    )
      totals.preserved++;
    if (savedRow) {
      // O Guia pode incorporar ao bruto uma prorrogação já lançada por fora.
      // Não aceitar os dois valores, nem inferir estorno pelo valor ou pela data.
      if (
        complements.has(savedRow.id) &&
        (
          [
            "checkin_date",
            "checkout_date",
            "channel",
            "gross_cents",
            "cleaning_cents",
            "platform_fee_cents",
            "owner_direct_cents",
            "payout_flow",
          ] as const
        ).some((key) => base[key] !== undefined && base[key] !== savedRow[key])
      ) {
        const review = await reconcileIdentity(savedRow, "inconsistent");
        totals.failed++;
        totals.preserved++;
        issue(
          review === "failed" ? "write" : "finance",
          review === "failed"
            ? "Falha ao marcar a divergência. Confira a prorrogação ou o extra antes de fechar."
            : "Reserva alterada no Guia. Confira se o extra ou a prorrogação já entrou na reserva antes de reimportar.",
        );
        continue;
      }
      const outcome = await updateChanged(savedRow, base);
      if (outcome === "updated") totals.updated++;
      else if (outcome === "failed") {
        totals.failed++;
        issue("write", "Falha ao salvar a atualização; confira este registro.");
      }
    } else {
      base["payout_flow"] = flow;
      if (context.userId !== undefined) base.created_by = context.userId;
      const { error: e } = await context.supabase
        .from("payout_reservations")
        .insert({ ...base, guest_name: base.guest_name ?? (r.guest_name || "Hóspede") });
      if (!e) {
        totals.imported++;
      } else {
        totals.failed++;
        issue(
          "write",
          e.code === "23505"
            ? "Reserva já vinculada. Confira se houve mudança de imóvel antes de fechar."
            : "Falha ao incluir a reserva. Confira este registro.",
        );
      }
    }
  }
  // Somente cancelamento ou bloqueio explícito no mesmo imóvel autoriza
  // retirar a cópia. Ausência na lista e mudança de mês não são cancelamento.
  const byId = new Map(all.map((r) => [r.id, r]));
  for (const row of inactive) {
    const remote = byId.get(row.central_reservation_id!);
    const cancelled = remote?.is_block || remote?.status === "cancelled";
    const protectedRow =
      hasProtectedHistory(row) || startedIds.has(row.id) || (cancelled && !receiptHistoryAvailable);
    const adjusted = row.manual_amounts?.length > 0 || adjustedIds.has(row.id);
    if (protectedRow) {
      totals.protected++;
      if (!cancelled) continue;
    } else if (adjusted) totals.kept++;
    if (protectedRow || adjusted || !cancelled) {
      // Não deixar um aviso transitório como única proteção contra fechamento
      // da competência antiga. Os valores e ajustes permanecem na mesma linha.
      const marker = cancelled ? CENTRAL_CANCELLED_OR_BLOCKED : "inconsistent";
      const review = await updateChanged(row, {
        missing_amounts: [...new Set([...(row.missing_amounts ?? []), marker])],
      });
      if (review === "failed") {
        totals.failed++;
        totals.issues.push({
          code: row.reservation_code ?? "Sem código",
          kind: "write",
          reason: "Não foi possível registrar a pendência. Confira o repasse antes de fechar.",
        });
        continue;
      }
      if (protectedRow || adjusted) continue;
      totals.failed++;
      totals.preserved++;
      totals.issues.push({
        code: row.reservation_code ?? "Sem código",
        kind: "remove",
        reason: remote
          ? "Mudança de competência. Registro mantido até sincronizar o mês de destino."
          : "Reserva ausente na lista do Guia. Registro mantido até confirmar a situação.",
      });
      continue;
    }
    const { error } = await context.supabase
      .from("payout_reservations")
      .delete()
      .match({ ...rowScope(row), manual_amounts: "{}" })
      .select("id")
      .single();
    if (!error) totals.removed++;
    else {
      totals.failed++;
      totals.issues.push({
        code: row.reservation_code ?? "Sem código",
        kind: "remove",
        reason: "Falha ao retirar reserva cancelada ou bloqueada. Confira o registro.",
      });
    }
  }
  return totals;
}

export async function runUpcomingSync(
  context: SyncContext,
  http: SyncHttp,
  today: string,
  months: number,
) {
  const [local, enrolled] = await Promise.all([
    context.supabase
      .from("implementation_projects")
      .select(
        "id,core_property_id,nickname,unit,tower,condominium_name,status,operational_status",
        {
          count: "exact",
        },
      )
      .not("core_property_id", "is", null),
    (context.supabase as Pick<SupabaseClient, "from">)
      .from("payout_sync_enrollments")
      .select("implementation_id,core_property_id", { count: "exact" })
      .eq("enabled", true),
  ]);
  const legacy = missingPayoutTable(enrolled.error, "payout_sync_enrollments");
  if (
    local.error ||
    !local.data ||
    local.count !== local.data.length ||
    (!legacy && (enrolled.error || !enrolled.data || enrolled.count !== enrolled.data.length))
  )
    throw new Error("Não foi possível ler todos os imóveis e autorizações da sincronização.");
  const grants = z
    .array(z.object({ implementation_id: z.string().uuid(), core_property_id: z.string().uuid() }))
    .parse(legacy ? [] : enrolled.data);
  const projects = local.data.filter(
    (p) =>
      canSyncPayoutProject(p.status) &&
      (p.status === "ativo" ||
        p.operational_status === "operacao" ||
        grants.some(
          (g) => g.implementation_id === p.id && g.core_property_id === p.core_property_id,
        )),
  );
  const total = { ...emptySyncTotals(), properties: 0, failedProperties: 0 };
  if (!projects.length) return total;
  // Até o vencimento, o job também retenta valores pendentes do mês anterior.
  // Chamadas interativas não ampliam o período solicitado pelo operador.
  const periods = monthsFrom(today, months);
  const current = today.slice(0, 7);
  if (!legacy && !context.userId && Number(today.slice(8, 10)) <= 10) {
    const prev = new Date(current + "-01T00:00:00Z");
    prev.setUTCMonth(prev.getUTCMonth() - 1);
    periods.unshift(prev.toISOString().slice(0, 7));
  }
  const from = periods[0] + "-01";
  const end = new Date(periods.at(-1) + "-01T00:00:00Z");
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  const to = end.toISOString().slice(0, 10);
  // Catálogo e reservas compartilhados só durante esta execução. Validação
  // de paginação e vínculo antes de usar o lote, inclusive no opt-in manual.
  const [properties, bookings] = await Promise.all([
    listAll(http, "properties"),
    listAll(http, "reservations", { checkin_from: from, checkin_to: to }),
  ]);
  const propertyById = new Map(properties.map((p) => [p.id, p]));
  const byProperty = new Map<string, unknown[]>();
  for (const item of bookings) {
    const property = z.string().uuid().parse(item["property_id"]);
    const group = byProperty.get(property) ?? [];
    group.push(item);
    byProperty.set(property, group);
  }
  // Uma carga financeira paginada por janela. Para uma janela com
  // vários meses, conferir também os vínculos locais antes de pular um mês
  // sem movimento. Assim um cancelamento não desaparece por ausência.
  const [financeById, localKeys] = await Promise.all([
    readFinanceWindow(http, from, to),
    periods.length > 1
      ? readPortfolioPages((start, end) =>
          context.supabase
            .from("payout_reservations")
            .select("id,implementation_id,checkin_date", { count: "exact" })
            .gte("checkin_date", from)
            .lte("checkin_date", to)
            .order("id")
            .range(start, end),
        )
      : Promise.resolve([]),
  ]);
  const hasLocal = new Set(
    localKeys.map((r) => r.implementation_id + ":" + r.checkin_date.slice(0, 7)),
  );
  for (const proj of projects) {
    try {
      if (
        !proj.core_property_id ||
        !payoutLinkMatches(proj, propertyById.get(proj.core_property_id))
      )
        throw new Error("Vínculo do imóvel divergente.");
      const all = byProperty.get(proj.core_property_id) ?? [];
      validateReservationList(all, proj.core_property_id);
      if (all.some((r) => r.checkin_date < from || r.checkin_date > to))
        throw new Error("Reserva fora da competência.");
      for (const month of periods) {
        const onlyPending = month < current;
        if (
          periods.length > 1 &&
          !hasLocal.has(proj.id + ":" + month) &&
          (onlyPending || !all.some((r) => r.checkin_date.startsWith(month)))
        )
          continue;
        const result = await syncProjectMonth(context, http, proj, month, all, {
          financeById,
          onlyPending,
        });
        addSyncTotals(total, result);
      }
      total.properties++;
    } catch {
      total.failed++;
      total.failedProperties++;
    }
  }
  return total;
}
