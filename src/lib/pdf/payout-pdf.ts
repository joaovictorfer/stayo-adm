import {
  closingReceivedCents,
  isClosingItem,
  countStays,
  computeStatement,
  competenceOf,
  isPayoutUnavailable,
  isStatementExcluded,
  reservationAdminPercent,
  reservationSplit,
  type StatementReservation,
  type StatementExpense,
  type StatementTransfer,
} from "../payout-statement";
import { hasCurrentFinanceContract } from "../finance-contract-version";
import { payoutHasUnresolvedFlow } from "../payout-presentation";
import { monthlySection, reportMonth } from "./payout-owner-lines";
import { renderOwnerReport } from "./payout-owner-render";
import { hasPendingIdentity } from "../payout-identity";
import type { PayoutSignature } from "./payout-signature";

export interface PayoutPdfReservation extends StatementReservation {
  id?: string;
  closing_nights?: number | null;
  closing_source?: string | null;
  reservation_code: string | null;
  channel: string;
  guest_name: string;
  guest_cpf: string | null;
  guest_document?: string | null;
  checkout_date: string;
}
export interface PayoutPdfExpense extends StatementExpense {
  description: string;
  category: string;
}
export interface PayoutPdfTransfer extends StatementTransfer {
  paid_on: string;
  method: string;
}
export type PayoutPdfPalette = Record<
  "navy" | "cobalt" | "coral" | "gold" | "paper" | "ink" | "muted" | "border" | "soft" | "onSolid",
  [number, number, number]
> & { success?: [number, number, number] };
export interface PayoutPdfInput {
  property: string;
  propertyCode: string;
  ownerName?: string | null;
  competence: string;
  adminFeePercent: number | null;
  reservations: PayoutPdfReservation[];
  expenses: PayoutPdfExpense[];
  transfers: PayoutPdfTransfer[];
  palette: PayoutPdfPalette;
  issuedAt?: Date;
  signature?: PayoutSignature;
  previewLabel?: string;
  assets?: { logo: Uint8Array; bodyFont: Uint8Array; headingFont: Uint8Array; cover?: Uint8Array };
}
const money = (c: number) =>
  (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
/** Full CPF is only used in the locally downloaded administrative document. */
/** Declarações da empresa no encerramento; a do Airbnb só quando há repasse direto pela plataforma. */
export function payoutDeclarations(opts: { hasAirbnbDirect: boolean; partial: boolean }) {
  return [
    opts.hasAirbnbDirect
      ? "Nos repasses diretos do Airbnb, o valor confirmado na conta do proprietário já está considerado no saldo. A divisão contratual, por si só, não comprova o pagamento."
      : "",
    "A STAYO Gramado declara que as informações deste demonstrativo correspondem às reservas registradas no período, com competência pela data de entrada (check-in).",
    "O valor líquido das reservas considera somente a hospedagem, com taxas e deduções excluídas uma única vez. As partes STAYO e proprietário são calculadas por reserva e não comprovam recebimento.",
    opts.partial
      ? "Documento parcial: há registros pendentes de conciliação listados acima; os valores não representam fechamento definitivo."
      : "",
  ].filter(Boolean);
}
export function payoutPdfCpf(value: string | null, foreignDocument?: string | null) {
  const digits = value?.replace(/\D/g, "") ?? "";
  if (digits.length === 11) return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  return foreignDocument ? `Doc. estrangeiro ${foreignDocument}` : "Não informado";
}
/** A retained document is not proof of the current titular while identity is pending. */
export function payoutRowLabel(row: PayoutPdfReservation) {
  return [row.guest_name, row.closing_note].filter(Boolean).join(" · ");
}
export function payoutPdfDocument(row: PayoutPdfReservation) {
  if (isClosingItem(row)) return "—";
  return hasPendingIdentity(row)
    ? "Identidade pendente"
    : payoutPdfCpf(row.guest_cpf, row.guest_document);
}
export function payoutPdfAmount(r: PayoutPdfReservation, key: string, cents: number) {
  return r.missing_amounts?.includes(key) ? "Não informado" : money(cents);
}
export function payoutPdfReadiness(
  input: Pick<PayoutPdfInput, "reservations" | "competence" | "adminFeePercent">,
) {
  return input.reservations
    .filter((r) => competenceOf(r.checkin_date) === input.competence)
    .every(
      (r) =>
        !isPayoutUnavailable(r) &&
        (isStatementExcluded(r) ||
          (closingReceivedCents(r, input.adminFeePercent) !== null &&
            reservationAdminPercent(r, input.adminFeePercent) !== null &&
            (r.missing_amounts?.length ?? 0) === 0 &&
            (!r.central_reservation_id || hasCurrentFinanceContract(r)))),
    );
}
/** Divisão contratual por reserva: base = diárias líquidas (bruto − limpeza − taxa do canal). */
export function payoutPdfSplit(r: PayoutPdfReservation, adminFeePercent: number | null) {
  const { base, stayo, owner, pct } = reservationSplit(r, adminFeePercent);
  return { base, stayo, owner, pct };
}

/** Mesma legenda nos três relatórios. A coluna do proprietário continua sendo contratual. */
export function payoutReceiptLabel(r: PayoutPdfReservation, percent: number | null) {
  const outside = closingReceivedCents(r, percent);
  if (outside === null) return "Recebimento direto a conferir. Saldo da reserva em apuração.";
  if (!outside) return "";
  const { owner } = reservationSplit(r, percent);
  return (
    "Já recebido pelo proprietário via plataforma " +
    money(outside) +
    " · Saldo da reserva pela STAYO " +
    money((owner ?? 0) - outside)
  );
}

/** Presentation totals reuse the selected statement; receipts are never inferred from a contractual split. */
export function payoutPdfBalance(
  input: Pick<
    PayoutPdfInput,
    "competence" | "adminFeePercent" | "reservations" | "expenses" | "transfers"
  >,
) {
  const rows = input.reservations.filter(
    (r) => competenceOf(r.checkin_date) === input.competence && !isStatementExcluded(r),
  );
  const statement = computeStatement(
    input.competence,
    input.adminFeePercent,
    input.reservations,
    input.expenses,
    input.transfers,
  );
  const direct = rows.filter((r) => r.payout_flow === "platform_auto");
  const receipts = rows.filter(
    (r) => r.payout_flow === "platform_auto" || (r.closing_received_cents ?? 0) > 0,
  );
  const received = (reservations: PayoutPdfReservation[]) =>
    statement.invalidReceiptCount > 0 ||
    payoutHasUnresolvedFlow(rows) ||
    reservations.some(
      (r) =>
        r.missing_amounts?.includes("owner_direct") ||
        r.missing_amounts?.includes("payout_pending"),
    )
      ? null
      : reservations.reduce(
          (sum, r) =>
            sum +
            (r.payout_flow === "platform_auto"
              ? r.owner_direct_cents
              : (closingReceivedCents(r, input.adminFeePercent) ?? 0)),
          0,
        );
  const directReceived = received(direct);
  return {
    reservationCount: countStays(rows),
    totalReservations: rows.reduce(
      (sum, r) => sum + payoutPdfSplit(r, input.adminFeePercent).base,
      0,
    ),
    airbnbReceived: received(receipts.filter((r) => r.channel === "airbnb")),
    autoConfirmed: directReceived,
    totalReceived:
      directReceived === null
        ? null
        : directReceived + statement.receivedOutside + statement.transferred,
    closingAmount: statement.ownerShare - statement.receivedOutside - statement.expenseTotal,
    // Automatic flows are settled outside STAYO; use documented receipts, not an estimated contractual entitlement.
    totalOwner:
      directReceived === null || statement.missingFeeCount || statement.unavailableCount
        ? null
        : statement.ownerShare + directReceived,
    otherDirectReceived: received(receipts.filter((r) => r.channel !== "airbnb")),
    hasOtherDirect: receipts.some((r) => r.channel !== "airbnb"),
    statement,
  };
}

/** Browser-safe renderer: no database, public link, upload or financial writes. */
export async function generatePayoutPdf(input: PayoutPdfInput): Promise<Uint8Array> {
  return renderOwnerReport(input, {
    title: "Relatório de repasse",
    monthly: { totalOwner: payoutPdfBalance(input).totalOwner },
    period: reportMonth(input.competence),
    property: input.property === input.propertyCode ? "" : input.property,
    owner: input.ownerName,
    sections: [monthlySection(input)],
  });
}
