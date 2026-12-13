import { describe, expect, it } from "vitest";
import { draftPricingIssue } from "./proposal-draft-pricing";

const service = { description: "Implantação", quantity: 2, unitValue: 50, discount: 0 };
describe("Modalidade gravada em propostas", () => {
  it.each([
    { pricing: "optional" },
    { optional: true },
    { pricing: "conditional" },
    { pricing: "conditional", included: false },
    { pricing: "tbd" },
    { pricing: "fixed", unitValue: 0 },
  ] as const)("avisa quando há risco de conversão %o", (fields) => {
    expect(draftPricingIssue([{ ...service, ...fields }])).toContain("Implantação");
  });

  it.each([
    { pricing: "fixed" },
    { pricing: "fixed", discount: 100 },
    { discount: 100 },
    { pricing: "optional", optional: true, included: false },
    { pricing: "tbd", unitValue: 0 },
    { unitValue: 0 },
  ] as const)("preserva valores compatíveis %o", (fields) => {
    expect(draftPricingIssue([{ ...service, ...fields }])).toBeNull();
  });
});
