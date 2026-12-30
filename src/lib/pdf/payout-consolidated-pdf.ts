import { ownerSection, reportMonth } from "./payout-owner-lines";
import { renderOwnerReport } from "./payout-owner-render";
import type { PayoutPdfPalette } from "./payout-pdf";
import {
  buildConsolidated,
  type ConsolidatedEdits,
  type ConsolidatedProperty,
} from "../payout-consolidated";
import type { PayoutSignature } from "./payout-signature";

export interface ConsolidatedPdfInput {
  competence: string;
  properties: ConsolidatedProperty[];
  edits: ConsolidatedEdits;
  palette: PayoutPdfPalette;
  signature?: PayoutSignature;
  issuedAt?: Date;
  assets?: { logo: Uint8Array; bodyFont: Uint8Array; headingFont: Uint8Array };
}

export async function generateConsolidatedPayoutPdf(
  input: ConsolidatedPdfInput,
): Promise<Uint8Array> {
  const { competence, properties, edits } = input;
  const first = properties[0];
  if (
    !first ||
    (properties.length > 1 &&
      (!first.ownerId || properties.some((p) => p.ownerId !== first.ownerId)))
  )
    throw new Error("Selecione imóveis de um único proprietário confirmado.");
  const { sections, extras } = buildConsolidated(competence, properties, edits);
  const single = properties.length === 1;
  return renderOwnerReport(input, {
    title: edits.title?.trim() || "Demonstrativo de repasse",
    period: reportMonth(competence),
    property: single ? first.name : properties.length + " imóveis",
    owner: first.ownerName,
    notes: [edits.notes, edits.declarations],
    extras,
    sections: sections.map(({ property, rows }) =>
      ownerSection({ ...property, competence }, single ? "" : property.name, rows),
    ),
  });
}
