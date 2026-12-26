import { describe, expect, it } from "vitest";
import { payoutReportBatches } from "./payout-report-batches";
import type { ConsolidatedProperty } from "./payout-consolidated";
const properties: ConsolidatedProperty[] = ["D306", "A206", "A303"].map((id) => ({
  id,
  name: id,
  ownerId: "owner-1",
  code: id,
  adminFeePercent: 20,
  reservations: [],
  expenses: [],
  transfers: [],
}));
describe("saída de relatórios", () => {
  it("unificado produz um documento com três imóveis", () => {
    const batches = payoutReportBatches(properties, {}, "unified");
    expect(batches).toHaveLength(1);
    expect(batches[0]?.properties.map((p) => p.id)).toEqual(["D306", "A206", "A303"]);
  });
  it.each(["owner-2", null])(
    "isola lançamentos e impede PDF único com proprietário diferente ou ausente (%s)",
    (ownerId) => {
      const people = properties.map((p, i) => (i === 1 ? { ...p, ownerId } : p));
      for (const format of ["separate", "unified"] as const) {
        const batches = payoutReportBatches(
          people,
          { notes: "Privado", extras: [{ id: "x", label: "Taxa", cents: 50 }] },
          format,
        );
        expect(batches).toHaveLength(3);
        for (const batch of batches) expect(batch.edits).toEqual({});
      }
    },
  );
  it("separado produz três documentos, um por imóvel", () => {
    expect(
      payoutReportBatches(properties, {}, "separate").map((b) => b.properties.map((p) => p.id)),
    ).toEqual([["D306"], ["A206"], ["A303"]]);
  });
  it("não duplica créditos ou débitos extras nos arquivos separados", () => {
    const batches = payoutReportBatches(
      properties,
      { extras: [{ id: "taxa", label: "Débito", cents: -100 }] },
      "separate",
    );
    expect(batches.map((b) => b.edits.extras?.[0]?.cents)).toEqual([-34, -33, -33]);
  });
});
