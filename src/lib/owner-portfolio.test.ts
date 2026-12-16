import { describe, expect, it } from "vitest";
import { filterOwners, ownerPropertyLinks, possibleDuplicateOwners } from "./owner-portfolio";
import type { ImplementationProject } from "../types/core";

describe("Carteira de proprietários", () => {
  it("mostra somente prospects em andamento e cruza a busca com o filtro", () => {
    const base = {
      name: "Pessoa ativa",
      email: "a@example.test",
      phone: "999",
      document: "fixture",
      lifecycleStatus: "ativo" as const,
    };
    const prospect = {
      ...base,
      name: "Em preparação",
      lifecycleStatus: "prospect" as const,
      document: null,
    };
    const archived = { ...base, name: "Arquivado", lifecycleStatus: "inativo" as const };
    const rows = [base, prospect, archived];
    expect(filterOwners(rows, "andamento", "")).toEqual([prospect]);
    expect(filterOwners(rows, "andamento", " ATIVA ")).toEqual([]);
    expect(filterOwners(rows, "pendencias", "A@EXAMPLE")).toEqual([prospect]);
    expect(filterOwners(rows, "arquivados", "99")).toEqual([archived]);
  });
  it("não atribui imóvel duplicado ou em conflito ao proprietário", () => {
    const owner = { id: "A", coreOwnerId: "externo" };
    const project = {
      id: "P1",
      ownerId: "A",
      coreOwnerId: "externo",
      corePropertyId: "I1",
    } as ImplementationProject;
    const incomplete = { ...project, id: "P2", coreOwnerId: null, corePropertyId: "I2" };
    const conflict = { ...project, id: "P3", coreOwnerId: "outro", corePropertyId: "I3" };
    expect(ownerPropertyLinks(owner, [project, incomplete, conflict])).toEqual({
      confirmed: [project],
      pending: 2,
    });
    expect(ownerPropertyLinks(owner, [project, { ...project, id: "P4", ownerId: "B" }])).toEqual({
      confirmed: [],
      pending: 1,
    });
  });
});

describe("Revisão de cadastros de proprietário", () => {
  const a = { id: "a", name: "  Contato   Três", phone: "(00) 90000-0000" };
  const b = { id: "b", name: "contato tres", phone: "+55 00 90000 0000" };
  it("agrupa IDs distintos só quando o telefone e o nome coincidem", () => {
    const different = { ...b, id: "c", name: "Outro contato" };
    const homonym = { ...a, id: "d", phone: "(00) 90000-0001" };
    const rows = Object.freeze([a, different, homonym, b]);
    expect(possibleDuplicateOwners(rows)).toEqual([[a, b]]);
    expect(rows).toHaveLength(4);
  });
  it("ignora a própria linha, dados ausentes e telefones parciais", () => {
    expect(possibleDuplicateOwners([a, a])).toEqual([]);
    for (const phone of [null, "", "11", "55 99****0000"])
      expect(
        possibleDuplicateOwners([
          { ...a, phone },
          { ...b, phone },
        ]),
      ).toEqual([]);
    expect(
      possibleDuplicateOwners([
        { ...a, name: "" },
        { ...b, name: " " },
      ]),
    ).toEqual([]);
  });
  it("permite buscar sem acentos e sem pontuação do telefone", () => {
    const record = { ...a, lifecycleStatus: "prospect" as const, document: null, email: null };
    expect(filterOwners([record], "todos", "contato tres")).toHaveLength(1);
    expect(filterOwners([record], "todos", "00900000000")).toHaveLength(1);
  });
});
