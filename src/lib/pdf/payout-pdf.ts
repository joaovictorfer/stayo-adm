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
import { monthlySection, reportMonth } from "./payout-monthly-data";
import { renderMonthlyReport } from "./payout-monthly-render";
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
  id?: string;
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
  expenseReceiptIds?: string[];
  transfers: PayoutPdfTransfer[];
  palette: PayoutPdfPalette;
  issuedAt?: Date;
  signature?: PayoutSignature;
  previewLabel?: string;
  assets?: { logo: Uint8Array; bodyFont: Uint8Array; headingFont: Uint8Array; cover?: Uint8Array };
}
const money = (c: number) =>
  (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
// Airbnb mark from Simple Icons (CC0), kept vector-sharp in the local PDF.
export const airbnbPath =
  "M12.001 18.275c-1.353-1.697-2.148-3.184-2.413-4.457-.263-1.027-.16-1.848.291-2.465.477-.71 1.188-1.056 2.121-1.056s1.643.345 2.12 1.063c.446.61.558 1.432.286 2.465-.291 1.298-1.085 2.785-2.412 4.458zm9.601 1.14c-.185 1.246-1.034 2.28-2.2 2.783-2.253.98-4.483-.583-6.392-2.704 3.157-3.951 3.74-7.028 2.385-9.018-.795-1.14-1.933-1.695-3.394-1.695-2.944 0-4.563 2.49-3.927 5.382.37 1.565 1.352 3.343 2.917 5.332-.98 1.085-1.91 1.856-2.732 2.333-.636.344-1.245.558-1.828.609-2.679.399-4.778-2.2-3.825-4.88.132-.345.395-.98.845-1.961l.025-.053c1.464-3.178 3.242-6.79 5.285-10.795l.053-.132.58-1.116c.45-.822.635-1.19 1.351-1.643.346-.21.77-.315 1.246-.315.954 0 1.698.558 2.016 1.007.158.239.345.557.582.953l.558 1.089.08.159c2.041 4.004 3.821 7.608 5.279 10.794l.026.025.533 1.22.318.764c.243.613.294 1.222.213 1.858zm1.22-2.39c-.186-.583-.505-1.271-.9-2.094v-.03c-1.889-4.006-3.642-7.608-5.307-10.844l-.111-.163C15.317 1.461 14.468 0 12.001 0c-2.44 0-3.476 1.695-4.535 3.898l-.081.16c-1.669 3.236-3.421 6.843-5.303 10.847v.053l-.559 1.22c-.21.504-.317.768-.345.847C-.172 20.74 2.611 24 5.98 24c.027 0 .132 0 .265-.027h.372c1.75-.213 3.554-1.325 5.384-3.317 1.829 1.989 3.635 3.104 5.382 3.317h.372c.133.027.239.027.265.027 3.37.003 6.152-3.261 4.802-6.975z";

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

/** Geração local. Não registra pagamento nem altera o saldo do fechamento. */
export async function generatePayoutPdf(input: PayoutPdfInput): Promise<Uint8Array> {
  const { statement } = payoutPdfBalance(input);
  return renderMonthlyReport(input, {
    property: input.property === input.propertyCode ? "" : input.property,
    period: reportMonth(input.competence),
    owner: input.ownerName,
    section: monthlySection(input, statement),
  });
}
