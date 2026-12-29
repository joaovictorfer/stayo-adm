import { isClosingItem, competenceOf, isStatementExcluded } from "./payout-statement";
import {
  payoutPdfBalance,
  payoutPdfSplit,
  type PayoutPdfReservation,
  type PayoutPdfExpense,
  type PayoutPdfTransfer,
} from "./pdf/payout-pdf";

export type ConsolidatedReservation = PayoutPdfReservation & { id: string };
/** One property's real data for the competence; balances always come from computeStatement. */
export interface ConsolidatedProperty {
  id: string;
  name: string;
  code: string;
  ownerId?: string | null;
  ownerName?: string | null;
  adminFeePercent: number | null;
  reservations: ConsolidatedReservation[];
  expenses: PayoutPdfExpense[];
  transfers: PayoutPdfTransfer[];
}
/** Document-only edits: never written back to reservations, balances or Pix. */
export interface ConsolidatedEdits {
  title?: string;
  notes?: string;
  declarations?: string;
  hidden?: string[];
  overrides?: Record<string, { base?: number; stayo?: number; owner?: number }>;
  extras?: { id: string; label: string; cents: number }[];
}
export interface ConsolidatedRow {
  id: string;
  reservation: ConsolidatedReservation;
  base: number;
  stayo: number | null;
  owner: number | null;
  pct: number | null;
  unknown: boolean;
  edited: boolean;
}

/** Divide a total deduction across properties in whole cents; the remainder goes to the first ones. */
export function splitDeduction(totalCents: number, count: number): number[] {
  if (count <= 0 || totalCents <= 0) return [];
  const base = Math.floor(totalCents / count),
    rest = totalCents - base * count;
  return Array.from({ length: count }, (_, i) => base + (i < rest ? 1 : 0));
}

export function buildConsolidated(
  competence: string,
  properties: ConsolidatedProperty[],
  edits: ConsolidatedEdits = {},
) {
  const hidden = new Set(edits.hidden ?? []);
  const sections = properties.map((p) => {
    const balance = payoutPdfBalance({
      competence,
      adminFeePercent: p.adminFeePercent,
      reservations: p.reservations,
      expenses: p.expenses,
      transfers: p.transfers,
    });
    const inMonth = p.reservations.filter(
      (r) => competenceOf(r.checkin_date) === competence && !isStatementExcluded(r),
    );
    const rows: ConsolidatedRow[] = inMonth
      .filter((r) => !hidden.has(r.id))
      .map((r) => {
        const split = payoutPdfSplit(r, p.adminFeePercent);
        const o = edits.overrides?.[r.id];
        const unknown =
          split.pct === null ||
          (!o &&
            (r.missing_amounts ?? []).some((k) =>
              ["gross", "cleaning", "platform_fee"].includes(k),
            ));
        return {
          id: r.id,
          reservation: r,
          pct: split.pct,
          unknown,
          edited: !!o,
          base: o?.base ?? split.base,
          stayo: o?.stayo ?? split.stayo,
          owner: o?.owner ?? split.owner,
        };
      });
    const expenses = p.expenses.filter((e) => competenceOf(e.occurred_on) === competence);
    return { property: p, rows, expenses, balance, hiddenCount: inMonth.length - rows.length };
  });
  const sum = (f: (s: (typeof sections)[number]) => number) =>
    sections.reduce((a, s) => a + f(s), 0);
  const extras = edits.extras ?? [];
  const extrasTotal = extras.reduce((a, e) => a + e.cents, 0);
  /** Real residual balance (after recorded deductions and transfers), the same one that drives Pix. */
  const realBalance = sum((s) => s.balance.statement.balance);
  const unresolved = sections.some(
    (s) =>
      s.balance.statement.missingFeeCount ||
      s.balance.statement.unavailableCount ||
      s.balance.statement.invalidReceiptCount ||
      s.balance.autoConfirmed === null,
  );
  const partial = sections.some((s) => !s.balance.statement.isFinalBalance);
  return {
    sections,
    extras,
    extrasTotal,
    partial,
    unresolved,
    totals: {
      reservations: sum((s) => s.rows.filter((r) => !isClosingItem(r.reservation)).length),
      base: sum((s) => s.rows.reduce((a, r) => a + r.base, 0)),
      stayo: sum((s) => s.rows.reduce((a, r) => a + (r.stayo ?? 0), 0)),
      owner: sum((s) => s.rows.reduce((a, r) => a + (r.owner ?? 0), 0)),
      receivedOutside: sum((s) => s.balance.statement.receivedOutside),
      automatic: sections.some((s) => s.balance.autoConfirmed === null)
        ? null
        : sum((s) => s.balance.autoConfirmed ?? 0),
      expenses: sum((s) => s.balance.statement.expenseTotal),
      transferred: sum((s) => s.balance.statement.transferred),
      realBalance,
      /** Document total = real balance plus document-only extra lines. */
      documentBalance: realBalance + extrasTotal,
    },
  };
}
