import { expect, it } from "vitest";
import { payoutLinkMatches, reconcilePayoutCatalog } from "./payout-catalog";
const id = "11111111-1111-4111-8111-111111111111";
const p = {
  id: "local",
  code: "Local",
  core_property_id: id,
  nickname: "Vêneto C201",
  unit: "201",
  condominium_name: "Vêneto",
};
const source = { id, code: "VE-C201", name: "VÊNETO C201", status: "active" };
it("requires both link and consistent identity even when the unit matches", () => {
  expect(payoutLinkMatches(p, source)).toBe(true);
  expect(payoutLinkMatches(p, { ...source, code: "VE-A201" })).toBe(false);
  expect(payoutLinkMatches(p, { ...source, name: "Vêneto A201", code: "VE-A201" })).toBe(false);
  expect(
    payoutLinkMatches(
      { ...p, nickname: "Ravena RV-A106", unit: "A106" },
      { ...source, name: "Ravena A106", code: "RV-A106" },
    ),
  ).toBe(true);
  expect(
    payoutLinkMatches(
      { ...p, nickname: "Laje de Pedra 101", unit: "101" },
      { ...source, name: "LAJE DE PEDRA", code: "LJ-101" },
    ),
  ).toBe(true);
  expect(
    payoutLinkMatches(
      { ...p, nickname: "Vêneto D306", unit: "306" },
      { ...source, name: "RAVENA A206", code: "RV-A206" },
    ),
  ).toBe(false);
  expect(payoutLinkMatches(p, { ...source, status: "inactive" })).toBe(false);
});
it("shows unlinked, conflicting and duplicated links separately, without guessing", () => {
  expect(reconcilePayoutCatalog([p], [source]).ready).toEqual([p]);
  for (const rows of [[], [p, p], [{ ...p, nickname: "Ravena A206" }]]) {
    const result = reconcilePayoutCatalog(rows, [source]);
    expect(result.ready).toHaveLength(0);
    expect(result.review).toHaveLength(1);
  }
  expect(() => reconcilePayoutCatalog([p], [{ id }])).toThrow();
});
