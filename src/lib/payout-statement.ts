import { hasCurrentFinanceContract } from "./finance-contract-version";

/**
 * Balancete mensal de repasse (valores em centavos).
 * - Repasse automático pela plataforma (ex.: Airbnb split): só informativo; saldo STAYO zero.
 * - Reservas recebidas pela STAYO: bruto − taxa da plataforma − limpeza − administração.
 * - Despesas do mês cobradas do proprietário e repasses já feitos são descontados.
 */
export type PayoutFlow = "platform_auto" | "stayo";
export interface StatementReservation { payout_flow: PayoutFlow; checkin_date: string; gross_cents: number; cleaning_cents: number; platform_fee_cents: number; owner_direct_cents: number; missing_amounts?: string[] | null; central_reservation_id?: string | null; notes?: string | null }
export interface StatementExpense { occurred_on: string; amount_cents: number; charged_to_owner: boolean }
export interface StatementTransfer { competence: string; amount_cents: number }

/** Competência = mês do check-in (AAAA-MM). */
export const competenceOf = (date: string) => date.slice(0, 7);
export function previousCompetence(today = new Date()) {
  const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
  return d.toISOString().slice(0, 7);
}

export function computeStatement(
  competence: string,
  adminFeePercent: number,
  reservations: StatementReservation[],
  expenses: StatementExpense[],
  transfers: StatementTransfer[],
) {
  const inMonth = reservations.filter((r) => competenceOf(r.checkin_date) === competence);
  const auto = inMonth.filter((r) => r.payout_flow === "platform_auto");
  const stayo = inMonth.filter((r) => r.payout_flow === "stayo");
  const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);

  const autoGross = sum(auto, (r) => r.gross_cents);
  const autoOwnerDirect = sum(auto, (r) => r.owner_direct_cents);
  const autoAdminFee = sum(auto, (r) => Math.round((Math.max(0, r.gross_cents - r.cleaning_cents - r.platform_fee_cents) * adminFeePercent) / 100));
  const autoOwnerCalculated = sum(auto, (r) => Math.max(0, r.gross_cents - r.cleaning_cents - r.platform_fee_cents) - Math.round((Math.max(0, r.gross_cents - r.cleaning_cents - r.platform_fee_cents) * adminFeePercent) / 100));
  const stayoGross = sum(stayo, (r) => r.gross_cents);
  const platformFees = sum(stayo, (r) => r.platform_fee_cents);
  const cleaning = sum(stayo, (r) => r.cleaning_cents);
  /** Administração calculada por reserva (diárias líquidas × %) para o relatório fechar coluna a coluna. */
  const adminFee = sum(stayo, (r) => Math.round((Math.max(0, r.gross_cents - r.cleaning_cents - r.platform_fee_cents) * adminFeePercent) / 100));
  const ownerShare = stayoGross - platformFees - cleaning - adminFee;
  const expenseTotal = sum(expenses.filter((e) => e.charged_to_owner && competenceOf(e.occurred_on) === competence), (e) => e.amount_cents);
  const transferred = sum(transfers.filter((t) => t.competence === competence), (t) => t.amount_cents);
  const balance = ownerShare - expenseTotal - transferred;
  const hasUnknown = (r: StatementReservation) => ["gross", "cleaning", "platform_fee", "owner_direct"].some(k => r.missing_amounts?.includes(k));
  /** Valor desconhecido não é zero; origem legada é pendência separada, não valor ausente. */
  const incompleteCount = stayo.filter(hasUnknown).length;
  const autoIncompleteCount = auto.filter(hasUnknown).length;
  /** Repasse direto sem comprovação: nem dívida da STAYO nem quitação; mantém o subtotal preliminar. */
  const directPayoutPendingCount = auto.filter((r) => r.missing_amounts?.includes("payout_pending")).length;
  const classificationCount = inMonth.filter((r) => r.missing_amounts?.some((m) => m.startsWith("classify:"))).length;
  const inconsistentCount = inMonth.filter((r) => r.missing_amounts?.includes("inconsistent")).length;
  const legacyCount = inMonth.filter((r) => r.central_reservation_id && !hasCurrentFinanceContract(r)).length;
  const isFinalBalance = incompleteCount === 0 && autoIncompleteCount === 0 && directPayoutPendingCount === 0 && classificationCount === 0 && inconsistentCount === 0 && legacyCount === 0;
  return {
    incompleteCount, autoIncompleteCount, complete: incompleteCount === 0 && autoIncompleteCount === 0,
    directPayoutPendingCount, classificationCount, inconsistentCount, legacyCount, isFinalBalance,
    subtotalKind: (isFinalBalance ? "final" : "preliminary") as "final" | "preliminary",
    autoCount: auto.length, autoGross, autoOwnerDirect, autoAdminFee, autoOwnerCalculated,
    stayoCount: stayo.length, stayoGross, platformFees, cleaning, adminFee, ownerShare,
    expenseTotal, transferred, balance,
    /** a_repassar: STAYO deve; a_compensar: proprietário deve; zerado. */
    status: balance > 0 ? "a_repassar" : balance < 0 ? "a_compensar" : "zerado",
  } as const;
}

export function compactCompetences(competences: string[]) {
  const values = [...new Set(competences)].sort();
  const ranges: [string, string][] = [];
  for (const value of values) {
    const last = ranges.at(-1);
    if (!last) { ranges.push([value, value]); continue; }
    const [y, m] = last[1].split("-").map(Number) as [number, number];
    const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
    if (next === value) last[1] = value; else ranges.push([value, value]);
  }
  const label = (c: string) => new Date(`${c}-01T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", timeZone: "UTC" });
  return ranges.map(([a, b]) => a === b ? label(a) : `${label(a)}–${label(b)}`).join("; ");
}

export interface AnnualMonth { competence: string; forecast: boolean; statement: ReturnType<typeof computeStatement>; reservationCount: number }
/**
 * Informe anual: soma dos 12 balancetes mensais (nunca armazenado).
 * Meses após o último mês fechado são "previstos"; com includeFuture=false ficam de fora.
 */
export function computeAnnualStatement(
  year: number, adminFeePercent: number,
  reservations: StatementReservation[], expenses: StatementExpense[], transfers: StatementTransfer[],
  opts: { includeFuture: boolean; lastClosed?: string },
) {
  const lastClosed = opts.lastClosed ?? previousCompetence();
  const months: AnnualMonth[] = [];
  for (let m = 1; m <= 12; m++) {
    const competence = `${year}-${String(m).padStart(2, "0")}`;
    const forecast = competence > lastClosed;
    if (forecast && !opts.includeFuture) continue;
    const statement = computeStatement(competence, adminFeePercent, reservations, expenses, transfers);
    months.push({ competence, forecast, statement, reservationCount: statement.autoCount + statement.stayoCount });
  }
  const t = (f: (s: ReturnType<typeof computeStatement>) => number) => months.reduce((a, m) => a + f(m.statement), 0);
  return {
    months,
    totals: {
      reservationCount: months.reduce((a, m) => a + m.reservationCount, 0),
      autoGross: t(s => s.autoGross), autoOwnerDirect: t(s => s.autoOwnerDirect),
      autoAdminFee: t(s => s.autoAdminFee), autoOwnerCalculated: t(s => s.autoOwnerCalculated),
      stayoGross: t(s => s.stayoGross), platformFees: t(s => s.platformFees), cleaning: t(s => s.cleaning),
      adminFee: t(s => s.adminFee), ownerShare: t(s => s.ownerShare), expenseTotal: t(s => s.expenseTotal),
      transferred: t(s => s.transferred), balance: t(s => s.balance),
    },
    hasForecast: months.some(m => m.forecast),
    incompleteMonths: months.filter(m => !m.statement.complete).map(m => m.competence),
    preliminaryMonths: months.filter(m => !m.statement.isFinalBalance).map(m => m.competence),
    isFinalBalance: months.every(m => m.statement.isFinalBalance) && !months.some(m => m.forecast),
  };
}
