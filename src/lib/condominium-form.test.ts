import { describe, expect, it } from "vitest";
import { condominiumMatches } from "./condominium-form";

const items = [
  { id: "a", name: "Residencial Vêneto", city: "Gramado" },
  { id: "b", name: "Residencial Veneto", city: "Canela" },
  { id: "c", name: "Residencial Vêneto", city: null },
  { id: "d", name: "Residencial Vêneto 2", city: "Gramado" },
  { id: "e", name: "Residencial Veneto", city: "Gramado" },
];

describe("Conferência de condomínios no portfólio e na oportunidade", () => {
  it("apresenta todos os homônimos, mesmo sem cidade, sem escolher o primeiro", () => {
    const matches = condominiumMatches(items, {
      name: " residencial  VENETO ",
      city: "  GRAMADO ",
    });
    expect(matches.map((item) => item.id)).toEqual(["a", "c", "e"]);
  });

  it("permite conferir os homônimos quando a cidade ainda não foi preenchida", () => {
    expect(
      condominiumMatches(items, { name: "Residencial Vêneto", city: " " }).map((c) => c.id),
    ).toEqual(["a", "b", "c", "e"]);
  });

  it("distingue cidades e nomes diferentes e ignora nomes vazios", () => {
    expect(
      condominiumMatches(items.slice(0, 1), { name: "Residencial Vêneto", city: "Canela" }),
    ).toEqual([]);
    expect(condominiumMatches(items, { name: "Residencial", city: "" })).toEqual([]);
    expect(condominiumMatches(items, { name: " ", city: "" })).toEqual([]);
  });
});
