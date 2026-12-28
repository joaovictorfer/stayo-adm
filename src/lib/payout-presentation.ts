import {
  closingReceivedCents,
  isStatementExcluded,
  reservationAdminPercent,
  reservationSplit,
  type PendingRecord,
  type StatementReservation,
} from "./payout-statement";

export function payoutHasUnresolvedFlow(reservations: StatementReservation[]) {
  return reservations.some(
    (r) =>
      !isStatementExcluded(r) &&
      (r.closing_receipt_stale || r.missing_amounts?.includes("payout_flow_pending")),
  );
}

/** Presentation only: contractual shares are never proof of a recipient's payment. */
export function payoutPresentation(reservations: StatementReservation[], percent: number | null) {
  const rows = reservations.filter((r) => !isStatementExcluded(r));
  const unknown = rows.some((r) =>
    r.missing_amounts?.some((k) => ["gross", "cleaning", "platform_fee"].includes(k)),
  );
  const splits = rows.map((r) => reservationSplit(r, percent));
  const unknownSplit = unknown || splits.some((r) => r.pct === null);
  const direct = rows.filter((r) => r.payout_flow === "platform_auto");
  const outside = rows.map((r) => closingReceivedCents(r, percent));
  const unconfirmed =
    outside.some((value) => value === null) ||
    payoutHasUnresolvedFlow(rows) ||
    direct.some((r) =>
      r.missing_amounts?.some((k) => ["owner_direct", "payout_pending"].includes(k)),
    );
  return {
    net: unknown ? null : splits.reduce((sum, r) => sum + r.base, 0),
    stayo: unknownSplit ? null : splits.reduce((sum, r) => sum + (r.stayo ?? 0), 0),
    owner: unknownSplit ? null : splits.reduce((sum, r) => sum + (r.owner ?? 0), 0),
    ownerDirectConfirmed: unconfirmed
      ? null
      : direct.reduce((sum, r) => sum + r.owner_direct_cents, 0) +
        outside.reduce<number>((sum, cents) => sum + (cents ?? 0), 0),
  };
}

/** Mixed or missing rates must not label every reservation with today's property rate. */
export function payoutDisplayRate(rows: StatementReservation[], fee: number | null) {
  const rates = new Set(
    rows.filter((r) => !isStatementExcluded(r)).map((r) => reservationAdminPercent(r, fee)),
  );
  return rates.size === 0 ? fee : rates.size === 1 ? ([...rates][0] ?? null) : null;
}

export function payoutRateLabel(pct: number | null, owner = false) {
  return pct === null ? "por reserva" : `${owner ? 100 - pct : pct}%`;
}

export function payoutPendingLabel({ code, guest, reasons }: PendingRecord) {
  return `${[code, guest].filter(Boolean).join(" · ")} — ${reasons.join("; ")}`;
}
