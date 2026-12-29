import { hasCurrentFinanceContract } from "./finance-contract-version";
import { IDENTITY_PENDING } from "./payout-identity";

/**
 * Balancete mensal de repasse (valores em centavos).
 * - Repasse automático pela plataforma (ex.: Airbnb split): só informativo; saldo STAYO zero.
 * - Reservas recebidas pela STAYO: bruto − taxa da plataforma − limpeza − administração.
 * - Despesas do mês cobradas do proprietário e repasses já feitos são descontados.
 */
export type PayoutFlow = "platform_auto" | "stayo";
export interface StatementReservation {
  closing_kind?: "extension" | "extra" | "cancellation" | "no_show" | "note" | null;
  closing_note?: string | null;
  /** Declaração do fechamento. Ausência não equivale à confirmação de zero. */
  closing_received_cents?: number | null;
  closing_receipt_revision?: number | null;
  closing_receipt_stale?: boolean | null;
  payout_flow: PayoutFlow;
  checkin_date: string;
  gross_cents: number;
  cleaning_cents: number;
  platform_fee_cents: number;
  owner_direct_cents: number;
  missing_amounts?: string[] | null;
  central_reservation_id?: string | null;
  notes?: string | null;
}
export const isClosingItem = (r: Pick<StatementReservation, "closing_kind">) =>
  !!r.closing_kind && r.closing_kind !== "note";
export const countStays = (rs: StatementReservation[]) =>
  rs.filter((r) => !isClosingItem(r)).length;
export interface StatementExpense {
  occurred_on: string;
  amount_cents: number;
  charged_to_owner: boolean;
}
export interface StatementTransfer {
  competence: string;
  amount_cents: number;
}

/** Marcadores em notes (sem schema novo): exclusão do demonstrativo, % vigente da reserva e taxa já descontada no líquido. */
export const STATEMENT_EXCLUDED_MARKER = "[statement-excluded]";
export const FEE_NETTED_MARKER = "[fee-netted]";
/** Pending in the finance feed. Never change a manual exclusion to track availability. */
export const RECEIVABLE_UNAVAILABLE = "receivable_unavailable";
/** O Core confirmou cancelamento/bloqueio. A linha permanece para preservar o histórico. */
export const CENTRAL_CANCELLED_OR_BLOCKED = "central_cancelled_or_blocked";
export const isCentralCancelledOrBlocked = (row: { missing_amounts?: readonly string[] | null }) =>
  !!row.missing_amounts?.includes(CENTRAL_CANCELLED_OR_BLOCKED);
type Eligibility = Pick<StatementReservation, "notes" | "missing_amounts">;
export const isPayoutUnavailable = (r: Eligibility) =>
  isCentralCancelledOrBlocked(r) || !!r.missing_amounts?.includes(RECEIVABLE_UNAVAILABLE);
export const isStatementExcluded = (r: Eligibility) =>
  isPayoutUnavailable(r) || !!r.notes?.includes(STATEMENT_EXCLUDED_MARKER);

export function payoutFee(value: unknown): number | null {
  if (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim())) value = Number(value);
  return typeof value === "number" && value >= 0 && value <= 100 ? value : null;
}

export function reservationAdminPercent(
  r: Pick<StatementReservation, "notes">,
  fallback: number | null,
) {
  if (!r.notes?.includes("[admin-pct:")) return payoutFee(fallback);
  const markers = [...r.notes.matchAll(/\[admin-pct:([^\]]*)\]/g)];
  return markers.length === 1 ? payoutFee(markers[0]?.[1]) : null;
}
export function administrationCents(base: number, pct: number) {
  // A comissão em centavos deve arredondar do mesmo jeito que numeric no PostgreSQL.
  const basisPoints = Math.round(pct * 100);
  return basisPoints / 100 === pct && Number.isSafeInteger(base * basisPoints)
    ? Math.round((base * basisPoints) / 10000)
    : Math.round((base * pct) / 100);
}
/**
 * Bruto para divisão = só hospedagem (parte STAYO sem limpeza + parte do proprietário).
 * Limpeza e taxa da plataforma saem uma única vez; se o valor já é o repasse líquido, a taxa não é descontada de novo.
 */
export function reservationSplit(r: StatementReservation, fallbackPercent: number | null) {
  const pct = reservationAdminPercent(r, fallbackPercent);
  const feeNetted = !!r.notes?.includes(FEE_NETTED_MARKER);
  const fee = feeNetted ? 0 : r.platform_fee_cents;
  const base = Math.max(0, r.gross_cents - r.cleaning_cents - fee);
  if (pct === null) return { base, stayo: null, owner: null, pct, fee };
  const stayo = administrationCents(base, pct);
  return { base, stayo, owner: base - stayo, pct, fee };
}

/** Só a parcela declarada de uma reserva administrada pode reduzir a obrigação da STAYO.
 * O repasse automático tem evidência própria e nunca entra novamente como dedução. */
export function closingReceivedCents(
  r: StatementReservation,
  fallbackPercent: number | null,
): number | null {
  if (r.closing_receipt_stale) return null;
  const amount = r.closing_received_cents;
  if (amount == null) return 0;
  if (
    r.payout_flow !== "stayo" ||
    !r.central_reservation_id ||
    isClosingItem(r) ||
    isStatementExcluded(r) ||
    r.owner_direct_cents !== 0 ||
    !Number.isSafeInteger(amount) ||
    amount < 0 ||
    r.missing_amounts?.some((key) => key !== IDENTITY_PENDING)
  )
    return null;
  const { owner } = reservationSplit(r, fallbackPercent);
  return owner !== null && Number.isSafeInteger(owner) && amount <= owner ? amount : null;
}

const REASONS: Record<string, string> = {
  gross: "valor bruto não informado",
  cleaning: "limpeza não informada",
  platform_fee: "taxa da plataforma a confirmar",
  owner_direct: "pagamento direto não informado",
  payout_pending: "pagamento direto sem comprovação",
  payout_flow_pending:
    "modalidade de repasse não configurada ou divergente; conciliação necessária",
  inconsistent: "dados inconsistentes no STAYO APP",
  [IDENTITY_PENDING]:
    "identificação do titular pendente; nome e documento precisam da mesma origem confirmada",
};
export interface PendingRecord {
  code: string;
  guest: string;
  reasons: string[];
}
/** Registros que impedem o fechamento definitivo; a lista é a mesma na tela e no PDF. */
export function statementPendingRecords(
  rows: (StatementReservation & {
    reservation_code?: string | null;
    guest_name?: string;
    checkout_date?: string;
  })[],
  fee?: number | null,
): PendingRecord[] {
  const out: PendingRecord[] = [];
  rows.forEach((r, i) => {
    // No financial amounts, holder or overlaps from an operational-only row enter the report.
    if (isPayoutUnavailable(r)) {
      out.push({
        code: r.reservation_code || "Sem código",
        guest: "",
        reasons: [
          isCentralCancelledOrBlocked(r)
            ? "reserva cancelada ou bloqueada no Guia, fora do cálculo até a conciliação"
            : "recebível indisponível, reserva fora do cálculo até a conciliação",
        ],
      });
      return;
    }
    if (isStatementExcluded(r)) return;
    const reasons: string[] = [];
    if (r.closing_receipt_stale)
      reasons.push("reserva alterada após a confirmação, confira novamente o valor já recebido");
    else if (fee !== undefined && closingReceivedCents(r, fee) === null)
      reasons.push(
        "recebimento declarado incompatível com a reserva ou com a parte do proprietário",
      );
    if (fee !== undefined && reservationAdminPercent(r, fee) === null)
      reasons.push("taxa de administração a confirmar");
    if (
      fee !== undefined &&
      r.payout_flow === "platform_auto" &&
      r.owner_direct_cents <= 0 &&
      (reservationSplit(r, fee).owner ?? 0) > 0 &&
      !r.missing_amounts?.some((k) => ["payout_pending", "owner_direct"].includes(k))
    )
      reasons.push("pagamento direto sem comprovação");
    for (const m of r.missing_amounts ?? [])
      reasons.push(
        m.startsWith("classify:") ? "classificação da estadia a confirmar" : (REASONS[m] ?? m),
      );
    if (r.central_reservation_id && !hasCurrentFinanceContract(r))
      reasons.push("conciliação v1.2 pendente");
    if (
      r.guest_name !== undefined &&
      (/^h[óo]spede stays$/i.test(r.guest_name.trim()) || !r.guest_name.trim())
    )
      reasons.push("nome e documento do hóspede a recuperar");
    if (r.checkout_date && !isClosingItem(r))
      for (const [j, o] of rows.entries())
        if (
          j !== i &&
          !isClosingItem(o) &&
          !isStatementExcluded(o) &&
          o.checkout_date &&
          r.checkin_date < o.checkout_date &&
          o.checkin_date < r.checkout_date
        ) {
          reasons.push(`sobreposição com ${o.guest_name ?? o.reservation_code ?? "outra reserva"}`);
          break;
        }
    if (reasons.length)
      out.push({
        code: r.reservation_code || "Sem código",
        guest: r.guest_name ?? "",
        reasons: [...new Set(reasons)],
      });
  });
  return out;
}

/** Competência = mês do check-in (AAAA-MM). */
export const competenceOf = (date: string) => date.slice(0, 7);
export function previousCompetence(today = new Date()) {
  const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
  return d.toISOString().slice(0, 7);
}

export function computeStatement(
  competence: string,
  adminFeePercent: number | null,
  reservations: StatementReservation[],
  expenses: StatementExpense[],
  transfers: StatementTransfer[],
) {
  const period = reservations.filter((r) => competenceOf(r.checkin_date) === competence);
  const inMonth = period.filter((r) => !isStatementExcluded(r));
  const unavailableCount = period.filter(isPayoutUnavailable).length;
  const missingFeeCount = inMonth.filter(
    (r) => reservationAdminPercent(r, adminFeePercent) === null,
  ).length;
  const auto = inMonth.filter((r) => r.payout_flow === "platform_auto");
  const stayo = inMonth.filter((r) => r.payout_flow === "stayo");
  const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);

  const autoGross = sum(auto, (r) => r.gross_cents);
  const autoOwnerDirect = sum(auto, (r) => r.owner_direct_cents);
  const sp = (r: StatementReservation) => reservationSplit(r, adminFeePercent);
  const autoAdminFee = sum(auto, (r) => sp(r).stayo ?? 0);
  const autoOwnerCalculated = sum(auto, (r) => sp(r).owner ?? 0);
  /** Participação direta sem comprovação: calculada, não paga e nunca dívida da STAYO. */
  const autoOwnerUnproven = sum(
    auto.filter(
      (r) =>
        r.missing_amounts?.includes("owner_direct") ||
        r.missing_amounts?.includes("payout_pending") ||
        r.owner_direct_cents <= 0,
    ),
    (r) => sp(r).owner ?? 0,
  );
  const stayoGross = sum(stayo, (r) => r.gross_cents);
  const platformFees = sum(stayo, (r) => sp(r).fee);
  const cleaning = sum(stayo, (r) => r.cleaning_cents);
  /** Administração calculada por reserva (diárias líquidas × %) para o relatório fechar coluna a coluna. */
  const adminFee = sum(stayo, (r) => sp(r).stayo ?? 0);
  const ownerShare = sum(stayo, (r) => sp(r).owner ?? 0);
  const receivedOutside = sum(stayo, (r) => closingReceivedCents(r, adminFeePercent) ?? 0);
  const invalidReceiptCount = inMonth.filter(
    (r) => closingReceivedCents(r, adminFeePercent) === null,
  ).length;
  const expenseTotal = sum(
    expenses.filter((e) => e.charged_to_owner && competenceOf(e.occurred_on) === competence),
    (e) => e.amount_cents,
  );
  const transferred = sum(
    transfers.filter((t) => t.competence === competence),
    (t) => t.amount_cents,
  );
  const balance = ownerShare - receivedOutside - expenseTotal - transferred;
  const hasUnknown = (r: StatementReservation) =>
    ["gross", "cleaning", "platform_fee", "owner_direct"].some((k) =>
      r.missing_amounts?.includes(k),
    );
  /** Valor desconhecido não é zero; origem legada é pendência separada, não valor ausente. */
  const incompleteCount = stayo.filter(hasUnknown).length;
  const autoIncompleteCount = auto.filter(hasUnknown).length;
  /** Repasse direto sem comprovação: nem dívida da STAYO nem quitação; mantém o subtotal preliminar. */
  const directPayoutPendingCount = auto.filter((r) =>
    r.missing_amounts?.includes("payout_pending"),
  ).length;
  const classificationCount = inMonth.filter((r) =>
    r.missing_amounts?.some((m) => m.startsWith("classify:")),
  ).length;
  const inconsistentCount = inMonth.filter((r) =>
    r.missing_amounts?.includes("inconsistent"),
  ).length;
  const legacyCount = inMonth.filter(
    (r) => r.central_reservation_id && !hasCurrentFinanceContract(r),
  ).length;
  const pendingRecords = statementPendingRecords(period, payoutFee(adminFeePercent));
  const isFinalBalance =
    pendingRecords.length === 0 &&
    incompleteCount === 0 &&
    autoIncompleteCount === 0 &&
    directPayoutPendingCount === 0 &&
    classificationCount === 0 &&
    inconsistentCount === 0 &&
    legacyCount === 0;
  return {
    unavailableCount,
    invalidReceiptCount,
    missingFeeCount,
    incompleteCount,
    autoIncompleteCount,
    complete: incompleteCount === 0 && autoIncompleteCount === 0,
    pendingRecords,
    autoOwnerUnproven,
    directPayoutPendingCount,
    classificationCount,
    inconsistentCount,
    legacyCount,
    isFinalBalance,
    subtotalKind: (isFinalBalance ? "final" : "preliminary") as "final" | "preliminary",
    autoCount: auto.length,
    autoGross,
    autoOwnerDirect,
    autoAdminFee,
    autoOwnerCalculated,
    stayoCount: countStays(stayo),
    itemCount: stayo.length - countStays(stayo),
    stayoGross,
    platformFees,
    cleaning,
    adminFee,
    ownerShare,
    receivedOutside,
    expenseTotal,
    transferred,
    balance,
    /** a_repassar: STAYO deve; a_compensar: proprietário deve; zerado. */
    status: balance > 0 ? "a_repassar" : balance < 0 ? "a_compensar" : "zerado",
  } as const;
}

export function compactCompetences(competences: string[]) {
  const values = [...new Set(competences)].sort();
  const ranges: [string, string][] = [];
  for (const value of values) {
    const last = ranges.at(-1);
    if (!last) {
      ranges.push([value, value]);
      continue;
    }
    const [y, m] = last[1].split("-").map(Number) as [number, number];
    const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
    if (next === value) last[1] = value;
    else ranges.push([value, value]);
  }
  const label = (c: string) =>
    new Date(`${c}-01T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", timeZone: "UTC" });
  return ranges.map(([a, b]) => (a === b ? label(a) : `${label(a)}–${label(b)}`)).join("; ");
}

export interface AnnualMonth {
  competence: string;
  forecast: boolean;
  statement: ReturnType<typeof computeStatement>;
  reservationCount: number;
}
/**
 * Informe anual: soma dos 12 balancetes mensais (nunca armazenado).
 * Meses após o último mês fechado são "previstos"; com includeFuture=false ficam de fora.
 */
export function computeAnnualStatement(
  year: number,
  adminFeePercent: number | null,
  reservations: StatementReservation[],
  expenses: StatementExpense[],
  transfers: StatementTransfer[],
  opts: { includeFuture: boolean; lastClosed?: string },
) {
  const lastClosed = opts.lastClosed ?? previousCompetence();
  const months: AnnualMonth[] = [];
  for (let m = 1; m <= 12; m++) {
    const competence = `${year}-${String(m).padStart(2, "0")}`;
    const forecast = competence > lastClosed;
    if (forecast && !opts.includeFuture) continue;
    const statement = computeStatement(
      competence,
      adminFeePercent,
      reservations,
      expenses,
      transfers,
    );
    months.push({
      competence,
      forecast,
      statement,
      reservationCount: statement.autoCount + statement.stayoCount,
    });
  }
  const t = (f: (s: ReturnType<typeof computeStatement>) => number) =>
    months.reduce((a, m) => a + f(m.statement), 0);
  return {
    months,
    totals: {
      reservationCount: months.reduce((a, m) => a + m.reservationCount, 0),
      autoGross: t((s) => s.autoGross),
      autoOwnerDirect: t((s) => s.autoOwnerDirect),
      autoAdminFee: t((s) => s.autoAdminFee),
      autoOwnerCalculated: t((s) => s.autoOwnerCalculated),
      stayoGross: t((s) => s.stayoGross),
      platformFees: t((s) => s.platformFees),
      cleaning: t((s) => s.cleaning),
      adminFee: t((s) => s.adminFee),
      ownerShare: t((s) => s.ownerShare),
      receivedOutside: t((s) => s.receivedOutside),
      expenseTotal: t((s) => s.expenseTotal),
      transferred: t((s) => s.transferred),
      balance: t((s) => s.balance),
    },
    hasForecast: months.some((m) => m.forecast),
    incompleteMonths: months.filter((m) => !m.statement.complete).map((m) => m.competence),
    preliminaryMonths: months.filter((m) => !m.statement.isFinalBalance).map((m) => m.competence),
    isFinalBalance:
      months.every((m) => m.statement.isFinalBalance) && !months.some((m) => m.forecast),
  };
}
