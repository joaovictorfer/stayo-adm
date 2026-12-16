import { expect, it } from "vitest";
import type { ImplementationProject } from "@/types/core";
import { filterProperties, portfolioSearch } from "./property-filters";

const details = {
  ownerId: null,
  ownerName: null,
  ownerPhone: null,
  condominiumName: null,
  unit: null,
  address: null,
  postalCode: null,
  city: null,
  propertyType: null,
  bedrooms: null,
  capacity: null,
  responsibleUserId: null,
  startDateEstimate: null,
  completionDateEstimate: null,
  notes: null,
  origin: null,
  createdAt: "2026-01-12T12:00:00Z",
  updatedAt: "2026-01-12T12:00:00Z",
  corePropertyId: null,
  coreOwnerId: null,
};
const fixtures: ImplementationProject[] = [
  {
    ...details,
    id: "um",
    nickname: "Chalé das Araucárias",
    code: "IMP-900",
    ownerPhone: "(00) 00000-1111",
    tower: "B",
    unit: "201",
    status: "ativo",
    corePropertyId: "vinculo",
  },
  {
    ...details,
    id: "dois",
    nickname: "Estúdio",
    code: "IMP-901",
    status: "prospect",
    operationalStatus: "nao_classificado",
  },
];
const all = { operation: "todos", status: "all", search: "", linked: false } as const;

it("combina palavras e normaliza o telefone, sem perder as não classificadas", () => {
  expect(filterProperties(fixtures, all)).toEqual(fixtures);
  expect(filterProperties(fixtures, { ...all, search: "201 chale" })).toEqual([fixtures[0]]);
  expect(filterProperties(fixtures, { ...all, search: "00000-1111" })).toEqual([fixtures[0]]);
  expect(filterProperties(fixtures, { ...all, operation: "nao_classificado" })).toEqual([
    fixtures[1],
  ]);
  expect(filterProperties(fixtures, { ...all, linked: true, operation: "operacao" })).toEqual([
    fixtures[0],
  ]);
  expect(filterProperties(fixtures, { ...all, linked: true, status: "prospect" })).toEqual([]);
});
it("o endereço só persiste situação e visualização válidas", () => {
  expect(
    portfolioSearch({ situacao: "todos", modo: "lista", telefone: "000", search: "contato" }),
  ).toEqual({});
  expect(portfolioSearch({ situacao: "invalido", modo: "invalido" })).toEqual({});
  expect(portfolioSearch({ situacao: "implantacao", modo: "cards" })).toEqual({
    situacao: "implantacao",
    modo: "cards",
  });
});
