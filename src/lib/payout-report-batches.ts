import {
  splitDeduction,
  type ConsolidatedEdits,
  type ConsolidatedProperty,
} from "./payout-consolidated";

/** Separate files allocate document-only extras exactly once, preserving whole cents. */
export function payoutReportBatches(
  properties: ConsolidatedProperty[],
  edits: ConsolidatedEdits,
  format: "unified" | "separate",
) {
  if (format === "unified") return [{ properties, edits }];
  return properties.map((property, index) => ({
    properties: [property],
    edits: {
      ...edits,
      extras: (edits.extras ?? []).map((extra) => ({
        ...extra,
        cents:
          (splitDeduction(Math.abs(extra.cents), properties.length)[index] ?? 0) *
          (extra.cents < 0 ? -1 : 1),
      })),
    },
  }));
}
