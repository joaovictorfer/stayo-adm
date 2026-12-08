import { isStatementExcluded, reservationSplit, type StatementReservation } from "./payout-statement";

/** Presentation only: contractual shares are never proof of a recipient's payment. */
export function payoutPresentation(reservations: StatementReservation[], percent: number) {
  const rows = reservations.filter(r => !isStatementExcluded(r));
  const unknown = rows.some(r => r.missing_amounts?.some(k => ["gross", "cleaning", "platform_fee"].includes(k)));
  const splits = rows.map(r => reservationSplit(r, percent));
  const direct = rows.filter(r => r.payout_flow === "platform_auto");
  const unconfirmed = direct.some(r => r.missing_amounts?.some(k => ["owner_direct", "payout_pending"].includes(k)));
  return {
    net: unknown ? null : splits.reduce((sum, r) => sum + r.base, 0),
    stayo: unknown ? null : splits.reduce((sum, r) => sum + r.stayo, 0),
    owner: unknown ? null : splits.reduce((sum, r) => sum + r.owner, 0),
    ownerDirectConfirmed: unconfirmed ? null : direct.reduce((sum, r) => sum + r.owner_direct_cents, 0),
  };
}