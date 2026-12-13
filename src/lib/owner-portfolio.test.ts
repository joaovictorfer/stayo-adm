import { describe, expect, it } from "vitest";
import { filterOwners, ownerPropertyLinks } from "./owner-portfolio";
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
