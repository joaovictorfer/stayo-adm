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
  resource: "reservations" | "owners" | "properties",
  extra: Record<string, string> = {},
) {
  const items: ReturnType<typeof validateSyncPage>["items"] = [];
  const seenIds = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < 20; page++) {
    const res = await http.get(`/admin/${resource}`, loose, {
      limit: "100",
      ...(resource === "reservations" ? { include_blocks: "true" } : {}),
      ...extra,
      ...(cursor ? { cursor } : {}),
    });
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

const channelOf = (c: string | null | undefined) => {
  const v = (c || "").toLowerCase();
  return v.includes("airbnb")
    ? "airbnb"
    : v.includes("booking")
      ? "booking"
      : v.includes("decolar")
        ? "decolar"
        : v.includes("diret")
          ? "direta"
          : "outro";
};
const cents = (amount: unknown) => {
  const value = asFields(amount)?.["cents"];
  return typeof value === "number" && value >= 0 ? value : null;
};

/** Importa (sem duplicar, por central_reservation_id) as reservas de um imóvel num mês; preserva valores ajustados manualmente. */
export async function syncProjectMonth(
  context: SyncContext,
  http: SyncHttp,
  proj: { id: string; core_property_id: string | null },
  month: string,
  cache?: unknown[],
  options: { fresh?: boolean } = {},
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
    cache ?? (await listAll(http, "reservations", { property_id: proj.core_property_id }));
  validateReservationList(all, proj.core_property_id);
  const rows = all.filter(
    (r) =>
      r.property_id === proj.core_property_id &&
      !r.is_block &&
      r.status !== "cancelled" &&
      String(r.checkin_date).startsWith(month),
  );
  totals.found = rows.length;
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
    const { error } = await context.supabase
      .from("payout_reservations")
      .update({ ...patch, updated_at: new Date().toISOString() })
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
  // A lista validada não repete IDs, então só as linhas pré-existentes precisam deste índice.
  const known = new Map(existing.map((row) => [row.central_reservation_id, row]));
  // Provider reads run in a three-slot pool; database writes happen afterwards.
  const readings = await mapSyncPool(rows, async (r) => {
    const saved = known.get(r.id);
    // Uma reserva movida de competência paga também preserva a identidade histórica.
    if (saved && paidMonths.has(String(saved.checkin_date).slice(0, 7)))
      return { r, protected: true as const, st: null };
    // A conclusão da limpeza não deve congelar uma pendência temporária do recebível.
    if (saved && hasProtectedHistory(saved) && !options.fresh && !isPayoutUnavailable(saved))
      return {
        r,
        protected: true as const,
        saved,
        st: await http.get(`/admin/reservations/${r.id}/statement`, loose),
      };
    const [st, financeResult] = await Promise.all([
      http.get(`/admin/reservations/${r.id}/statement`, loose),
      http.get(`${FINANCE_RECEIVABLE_PATH}/${r.id}`, loose),
    ]);
    return { r, protected: false as const, st, financeResult };
  });
  // As chamadas ao APP podem demorar. Revalidar a competência e a origem das
  // reservas movidas antes da primeira escrita. A transação final ainda cabe ao banco.
  const active = new Set(rows.map((r) => r.id));
  const inactive = existing.filter(
    (row) =>
      row.central_reservation_id &&
      row.checkin_date.startsWith(month) &&
      !active.has(row.central_reservation_id),
  );
  // Mesmo um item estornado mantém sua referência histórica. Uma reserva
  // cancelada com histórico precisa de conciliação em vez de exclusão.
  const adjustedIds = new Set(
    inactive.length
      ? (
          await history<{ reservation_id: string | null }>(
            (context.supabase as Pick<SupabaseClient, "from">)
              .from("payout_closing_items")
              .select("reservation_id", { count: "exact" })
              .eq("implementation_id", proj.id)
              .limit(1001),
          )
        ).map((ref) => ref.reservation_id)
      : [],
  );
  if (inactive.length || readings.some((reading) => reading.st !== null)) {
    const affectedMonths = new Set([month]);
    for (const { r } of readings) {
      const saved = known.get(r.id);
      if (saved) affectedMonths.add(saved.checkin_date.slice(0, 7));
    }
    const latest = await readTransfers();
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
        missing_amounts: identityPendingMarkers(reading.saved.missing_amounts, identity.complete),
      };
      if ((await updateChanged(reading.saved, patch)) === "failed") {
        totals.failed++;
        issue(
          "write",
          "Falha ao salvar a identidade do registro protegido; confira este registro.",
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
    const matches =
      detail?.["reservation_id"] === r.id &&
      (detail["property_id"] === undefined || detail["property_id"] === proj.core_property_id) &&
      (detail["property"] === undefined ||
        asFields(detail["property"])?.["id"] === proj.core_property_id);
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
          guest_cpf: null,
          guest_document: null,
        });
    }
    const missing: string[] = [];
    const manual: string[] = savedRow?.manual_amounts ?? [];
    // O STAYO APP é a fonte de quem recebeu: pagamento direto informado define a modalidade da reserva.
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
      const review = await updateChanged(savedRow, {
        missing_amounts: [...new Set([...(savedRow.missing_amounts ?? []), "payout_flow_pending"])],
      });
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
      base["missing_amounts"] = [...(savedRow?.missing_amounts ?? []), RECEIVABLE_UNAVAILABLE];
    } else if (contract) {
      missing.push(...contract.markers);
      // Recebível sem bruto/taxa, mas o App já tem o valor real lido do canal: usa esse valor em vez de "Não informado".
      const obs = asFields(fin?.["channel_observation"]);
      let observed = false;
      for (const key of ["gross", "cleaning", "platform_fee"] as const) {
        let v = contract.values[key] ?? null;
        const o = asFields(obs?.[key]);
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
      missing.push("inconsistent");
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
    }
    // Sem classificação do App, a reserva Airbnb segue pendente de confirmação de quem recebeu.
    const flowUnknown = !appFlow && !cond?.payout_mode && base["channel"] === "airbnb";
    if (flowUnknown)
      issue("flow", "STAYO APP ainda não informou quem recebeu; modalidade mantida para revisão.");
    const pendingBase: string[] = base["missing_amounts"] ?? existingRow?.missing_amounts ?? [];
    if (flowUnknown)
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
    const protectedRow = hasProtectedHistory(row) || startedIds.has(row.id);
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
  const {
    data: projects,
    count,
    error,
  } = await context.supabase
    .from("implementation_projects")
    .select("id,core_property_id,nickname,unit,condominium_name", { count: "exact" })
    .or("operational_status.eq.operacao,status.eq.ativo")
    .not("core_property_id", "is", null);
  if (error || !projects || count !== projects.length)
    throw new Error("Não foi possível ler todos os imóveis.");
  const total = { ...emptySyncTotals(), properties: 0, failedProperties: 0 };
  for (const proj of projects ?? []) {
    try {
      if (!proj.core_property_id) throw new Error("Vínculo do imóvel indisponível.");
      await checkPayoutLink(http, proj);
      const all = await listAll(http, "reservations", { property_id: proj.core_property_id });
      for (const month of monthsFrom(today, months)) {
        const r = await syncProjectMonth(context, http, proj, month, all);
        addSyncTotals(total, r);
      }
      total.properties++;
    } catch {
      total.failed++;
      total.failedProperties++;
    }
  }
  return total;
}
