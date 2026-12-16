import {
  computeStatement,
  type StatementExpense,
  type StatementReservation,
  type StatementTransfer,
} from "./payout-statement";

/** Prazo de repasse STAYO: dia 10 do mês seguinte à competência (AAAA-MM). */
export function payoutDueDate(competence: string) {
  const y = Number(competence.slice(0, 4)),
    m = Number(competence.slice(5, 7));
  return new Date(Date.UTC(y, m, 10)).toISOString().slice(0, 10);
}

export type ClosingState = "incompleto" | "preliminar" | "a_repassar" | "ok";
export interface ClosingRow {
  implementationId: string;
  state: ClosingState;
  balance: number;
  missing: number;
  preliminary: number;
  dueDay10: boolean;
  reportOnly: boolean;
}

/** Lembrete do fechamento: deriva saldos pelo mesmo computeStatement do relatório, nunca grava. */
export function payoutClosingSummary(
  competence: string,
  ids: string[],
  fees: Record<string, number | null>,
  reservations: (StatementReservation & { implementation_id: string })[],
  expenses: (StatementExpense & { implementation_id: string })[],
  transfers: (StatementTransfer & { implementation_id: string })[],
  modes: Record<string, string | null> = {},
): ClosingRow[] {
  return ids.map((id) => {
    const s = computeStatement(
      competence,
      fees[id] ?? null,
      reservations.filter((r) => r.implementation_id === id),
      expenses.filter((e) => e.implementation_id === id),
      transfers.filter((t) => t.implementation_id === id),
    );
    const preliminary = Math.max(
      s.pendingRecords.length,
      s.directPayoutPendingCount + s.classificationCount + s.inconsistentCount + s.legacyCount,
    );
    const state: ClosingState = !s.complete
      ? "incompleto"
      : preliminary > 0
        ? "preliminar"
        : s.balance > 0
          ? "a_repassar"
          : "ok";
    const needsStayoSettlement = s.balance > 0 || s.incompleteCount > 0;
    const reportOnly =
      !needsStayoSettlement && modes[id] === "day10_report" && s.autoCount + s.stayoCount > 0;
    return {
      implementationId: id,
      state,
      balance: s.balance,
      missing: s.incompleteCount + s.autoIncompleteCount,
      preliminary,
      dueDay10: needsStayoSettlement || reportOnly,
      reportOnly,
    };
  });
}
