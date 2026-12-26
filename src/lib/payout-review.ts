import { hasCurrentFinanceContract } from "./finance-contract-version";
import { payoutPresentation } from "./payout-presentation";
import {
  FEE_NETTED_MARKER,
  isPayoutUnavailable,
  isStatementExcluded,
  reservationSplit,
  type StatementReservation,
} from "./payout-statement";

type Entry = StatementReservation & { channel: string };

/** Display only. Never write the assumed fee, clear a marker or authorize closing from a preview. */
export function reviewSplit(row: Entry, percent: number | null) {
  const pending = row.missing_amounts ?? [];
  const split = reservationSplit(row, percent);
  const netted = !!row.notes?.includes(FEE_NETTED_MARKER);
  const feeUnknown = pending.includes("platform_fee");
  const legacy = !!row.central_reservation_id && !hasCurrentFinanceContract(row);
  const scenario =
    feeUnknown &&
    row.channel === "direta" &&
    row.payout_flow === "stayo" &&
    row.platform_fee_cents === 0 &&
    !netted &&
    !legacy &&
    !isStatementExcluded(row) &&
    split.pct !== null &&
    pending.every((key): boolean => key === "platform_fee" || key === "identity_pending");
  const unavailable =
    isStatementExcluded(row) ||
    legacy ||
    pending.some(
      (key) =>
        [
          "gross",
          "cleaning",
          "inconsistent",
          "payout_flow_pending",
          "legacy_unreconciled",
        ].includes(key) || key.startsWith("classify:"),
    ) ||
    (feeUnknown && !scenario);
  return {
    netted,
    scenario,
    base: unavailable ? null : split.base,
    owner: unavailable ? null : split.owner,
    stayo: unavailable ? null : split.stayo,
    pct: split.pct,
    directConfirmed:
      row.payout_flow === "platform_auto" &&
      !unavailable &&
      (row.owner_direct_cents > 0 || split.owner === 0) &&
      !pending.includes("owner_direct") &&
      !pending.includes("payout_pending"),
  };
}

/** Reuse the statement's amounts only if every contribution can be explained. */
export function reviewMonth(rows: Entry[], percent: number | null) {
  const included = rows.filter((row) => !isStatementExcluded(row));
  const splits = included.map((row) => reviewSplit(row, percent));
  const unavailable = rows.some(isPayoutUnavailable) || splits.some((s) => s.owner === null);
  const scenario = !unavailable && splits.some((s) => s.scenario);
  const amounts = payoutPresentation(included, percent);
  const auto = included.filter((row) => row.payout_flow === "platform_auto");
  const directPending = auto.some((row) => !reviewSplit(row, percent).directConfirmed);
  const sum = (key: "base" | "owner" | "stayo") =>
    splits.reduce((total, item) => total + (item[key] ?? 0), 0);
  return {
    scenario,
    unavailable,
    directPending,
    net: unavailable ? null : scenario ? sum("base") : amounts.net,
    stayo: unavailable ? null : scenario ? sum("stayo") : amounts.stayo,
    owner: unavailable ? null : scenario ? sum("owner") : amounts.owner,
  };
}
