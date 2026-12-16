import { describe, expect, it } from "vitest";
import { buildContractCopy } from "./contract-copy";
import {
  contractImplementationTerms,
  implementationFeeFromSnapshot,
} from "./contract-implementation-fee";
import { contractFieldsSchema } from "./contract-preparation";
import { pricingIssues, resolvePricing } from "./proposal-pricing";
import type { ProposalItem } from "../types/core";

const item: ProposalItem = {
  description: "Implantação",
  quantity: 2,
  unitValue: 250,
  discount: 0,
  total: 500,
};
const waived = { ...item, discount: 500, total: 0 };
const snapshot = (service: ProposalItem) => ({ items: [service], total: service.total });
const copy = (implementationFee?: number | null) =>
  buildContractCopy({
    people: [],
    ownerAddress: {},
    property: {},
    conditions: {},
    implementationFee,
  });

describe("implantação no item 15 da minuta", () => {
  it("preserva a isenção integral de versões sem metadados de preço", () => {
    const original = Object.freeze(snapshot(Object.freeze(waived)));
    expect(resolvePricing(waived)).toBe("fixed");
    expect(pricingIssues(waived)).toEqual([]);
    const terms = contractImplementationTerms([
      { version: 4, status: "accepted", snapshot: original },
    ]);
    expect(terms.fee).toBe(0);
    expect(terms.source).toContain("v4 aceita");
    expect(terms.source).toContain(
      "Bruto R$ 500,00 · Desconto R$ 500,00 · Implantação líquida R$ 0,00",
    );
    const result = copy(terms.fee);
    for (const output of [result.text, result.html, result.summaryText, result.summaryHtml]) {
      expect(output).toContain("R$ 0,00 (zero reais)");
      expect(output).not.toContain("quinhentos reais");
    }
  });

  it("aceita preço fixo zero explícito sem inferir isenção de preço pendente", () => {
    const free = { ...item, unitValue: 0, total: 0 };
    expect(implementationFeeFromSnapshot(snapshot({ ...free, pricing: "fixed" }))).toBe(0);
    expect(implementationFeeFromSnapshot(snapshot(free))).toBeNull();
    expect(pricingIssues({ ...free, pricing: "fixed" })).toEqual([]);
    for (const pricing of ["optional", "conditional", "tbd"] as const) {
      expect(implementationFeeFromSnapshot(snapshot({ ...waived, pricing }))).toBeNull();
      expect(implementationFeeFromSnapshot(snapshot({ ...item, pricing }))).toBeNull();
    }
  });

  it("não desconta duas vezes nem transforma pagamento em isenção", () => {
    const partial = { ...item, discount: 25.25, total: 474.75, paid: true };
    expect(implementationFeeFromSnapshot(snapshot(item))).toBe(500);
    expect(implementationFeeFromSnapshot(snapshot(partial))).toBe(474.75);
    expect(
      implementationFeeFromSnapshot({
        items: [partial, { ...item, pricing: "optional" }, { ...item, pricing: "conditional" }],
        total: 1474.75,
      }),
    ).toBe(474.75);
  });

  it("não presume cobrança para opcionais de versões antigas sem pricing no snapshot", () => {
    const optional = { ...item, optional: true, included: true };
    const required = { ...waived, optional: false, included: true };
    const draftItemOptions = [{ ...optional, included: false }, required, optional];
    const legacy = { items: [waived, item], total: 500 };
    const current = { items: [waived, { ...item, pricing: "optional" as const }], total: 500 };
    expect(implementationFeeFromSnapshot(legacy, draftItemOptions)).toBeNull();
    expect(implementationFeeFromSnapshot(current, draftItemOptions)).toBe(0);
    expect(
      contractImplementationTerms([
        { version: 2, status: "accepted", snapshot: legacy, draftItemOptions },
      ]).fee,
    ).toBeNull();
  });

  it("indica aceite pendente se a proposta vigente sucedeu a aceita", () => {
    const older = { version: 1, status: "accepted", snapshot: snapshot(item) } as const;
    const latest = { version: 2, status: "published", snapshot: snapshot(waived) } as const;
    const draft = { version: 3, status: "draft", snapshot: null } as const;
    const previous = { version: 4, status: "superseded", snapshot: snapshot(item) } as const;
    const terms = contractImplementationTerms([draft, older, previous, latest]);
    expect(terms.fee).toBe(0);
    expect(terms.source).toContain("v2 publicada, aceite pendente");
    expect(contractImplementationTerms([draft, previous]).fee).toBeNull();
  });

  it("não presume valor quando falta confirmação", () => {
    expect(implementationFeeFromSnapshot(null)).toBeNull();
    expect(implementationFeeFromSnapshot({ items: [], total: 0 })).toBeNull();
    expect(implementationFeeFromSnapshot({ items: [item], total: 600 })).toBeNull();
    for (const unknown of [undefined, null, NaN, -1, Infinity]) {
      expect(copy(unknown).rows[14]?.body).toBe("[A DEFINIR]");
      const result = contractFieldsSchema.safeParse({ implementationFee: unknown });
      expect(
        !result.success &&
          result.error.issues.some((issue) => issue.path[0] === "implementationFee"),
      ).toBe(true);
    }
  });
});
