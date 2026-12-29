import { computeAnnualStatement, competenceOf } from "../payout-statement";
import { ownerSection, reportMonth } from "./payout-owner-lines";
import { renderOwnerReport } from "./payout-owner-render";
import {
  payoutPdfCpf,
  type PayoutPdfReservation,
  type PayoutPdfExpense,
  type PayoutPdfTransfer,
  type PayoutPdfPalette,
} from "./payout-pdf";
import type { PayoutSignature } from "./payout-signature";

export interface AnnualPdfInput {
  property: string;
  propertyCode: string;
  ownerName?: string | null;
  ownerDocument?: string | null;
  year: number;
  includeFuture: boolean;
  adminFeePercent: number | null;
  reservations: PayoutPdfReservation[];
  expenses: PayoutPdfExpense[];
  transfers: PayoutPdfTransfer[];
  palette: PayoutPdfPalette;
  issuedAt?: Date;
  lastClosed?: string;
  signature?: PayoutSignature;
  previewLabel?: string;
  assets?: { logo: Uint8Array; bodyFont: Uint8Array; headingFont: Uint8Array };
}
export function ownerDocumentLabel(v?: string | null) {
  const d = v?.replace(/\D/g, "") ?? "";
  if (d.length === 11) return `CPF ${payoutPdfCpf(d)}`;
  if (d.length === 14)
    return `CNPJ ${d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5")}`;
  return "Documento não informado";
}

/** Informe anual local: soma dos balancetes mensais, sem upload nem publicação. */
export async function generateAnnualPayoutPdf(input: AnnualPdfInput): Promise<Uint8Array> {
  const annual = computeAnnualStatement(
    input.year,
    input.adminFeePercent,
    input.reservations,
    input.expenses,
    input.transfers,
    {
      includeFuture: input.includeFuture,
      ...(input.lastClosed ? { lastClosed: input.lastClosed } : {}),
    },
  );
  const sections = annual.months
    .filter(
      ({ competence, statement: s }) =>
        s.autoCount ||
        s.stayoCount ||
        s.itemCount ||
        s.unavailableCount ||
        s.transferred ||
        s.expenseTotal ||
        input.reservations.some(
          (r) => competenceOf(r.checkin_date) === competence && !s.isFinalBalance,
        ),
    )
    .map(({ competence, forecast }) =>
      ownerSection(
        { ...input, competence },
        reportMonth(competence) + (forecast ? " · previsto" : ""),
      ),
    );
  return renderOwnerReport(input, {
    title: "Informe anual de repasses",
    period: String(input.year),
    property: input.property || input.propertyCode,
    owner: input.ownerName,
    forecast: annual.hasForecast,
    sections,
  });
}
