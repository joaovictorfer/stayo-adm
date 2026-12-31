import { expect, it } from "vitest";
import { hasPropertyConflict } from "./property-conflict";
import { payoutLinkMatches, reconcilePayoutCatalog } from "./payout-catalog";

const id = "11111111-1111-4111-8111-111111111111";
const local = {
  id: "one",
  code: "IMP-1",
  nickname: "Ravena A206",
  tower: "A",
  unit: "206",
  condominium_name: "Residencial Ravena",
  core_property_id: id,
};
const remote = {
  id,
  name: "RAVENA A206",
  code: "IMV-00028",
  property_code: "RV-A206",
  status: "active",
};

it.each([
  [{ unit: "A106" }, {}],
  [{ unit: "D306" }, {}],
  [{ tower: "B - Veneza" }, {}],
  [{ tower: "Torre B" }, {}],
  [{ nickname: "Vêneto A206", condominium_name: "Vêneto" }, {}],
  [{ nickname: null }, { name: "Vêneto A206", property_code: "VE-A206" }],
  [{ nickname: "Ravena A106" }, {}],
  [{}, { code: "RV-A106" }],
  [{}, { property_code: "VE-D306" }],
  [{}, { property_code: "RV-1206" }],
  [{}, { name: "Ravena A106" }],
  [{}, { name: "Ravena B206" }],
  [{}, { code: "VE-A206" }],
] as const)("blocks conflicting fields before link or sync %j %j", (p, r) => {
  expect(hasPropertyConflict({ ...local, ...p }, { ...remote, ...r })).toBe(true);
  expect(payoutLinkMatches({ ...local, ...p }, { ...remote, ...r })).toBe(false);
});

it.each([
  ["Ravena RV-A106", "A106", "A", "RAVENA A106", "RV-A106"],
  ["Delle Alpi 506B", "506", "Bloco B", "DELLE ALPI 506B", "DL-B506"],
  ["Ravena A303", "303a", "A", "RAVENA A303", "RV-A303"],
  ["Vêneto D306", "306", "D - Treviso", "VÊNETO D306", "VE-D306"],
  ["Laje de Pedra 101", "101", "Residencial Platános", "LAJE DE PEDRA", "LJ-101"],
  ["Ravena B406", "406", "Torre B", "RAVENA B406", "RV-B406"],
  ["Mondeville 205", "205", null, "MONDEVILLE 205", "MV-205"],
])(
  "accepts %s without confusing sequential identifiers with unit numbers",
  (nickname, unit, tower, name, code) => {
    const p = { ...local, nickname, unit, tower, condominium_name: null };
    expect(payoutLinkMatches(p, { ...remote, name, code, property_code: "IMV-00030" })).toBe(true);
    expect(payoutLinkMatches(p, { ...remote, name, property_code: code })).toBe(true);
  },
);
it("does not assign reverse links to properties sharing a single owner", () => {
  const dId = "22222222-2222-4222-8222-222222222222";
  const d = {
    ...local,
    id: "two",
    code: "IMP-2",
    core_property_id: dId,
    nickname: "Vêneto D306",
    unit: "306",
    tower: "D",
    condominium_name: "Vêneto",
  };
  const properties = [
    remote,
    { ...remote, id: dId, code: "VE-D306", property_code: "IMV-00023", name: "VÊNETO D306" },
  ];
  const projects = [local, d].map((p) => ({ ...p, owner_id: "same-owner" }));
  expect(reconcilePayoutCatalog(projects, properties).ready).toHaveLength(2);
  const swapped = projects.map((p) => ({
    ...p,
    core_property_id: p.core_property_id === id ? dId : id,
  }));
  const result = reconcilePayoutCatalog(swapped, properties);
  expect(result.ready).toEqual([]);
  expect(result.review).toHaveLength(2);
});
