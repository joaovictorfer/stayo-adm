import { describe, expect, it } from "vitest";
import { blockedSectionFor } from "./navigation";
import { ownerActionAccess } from "./owner-actions";

describe("ações de proprietário nas fichas e nos repasses", () => {
  it.each([
    ["super_admin", true, true, true],
    ["admin", true, true, true],
    ["commercial", true, true, false],
    ["operations", true, false, false],
    ["finance", false, false, false],
    ["viewer", false, false, false],
  ] as const)("%s só recebe ações com destino permitido", (role, property, owner, canImport) => {
    const access = ownerActionAccess({ role, active: true });
    expect(access.canOpenProperty).toBe(property);
    expect(access.canManageOwner).toBe(owner);
    expect(access.canImportOwners).toBe(canImport);
    expect(access.canOpenProperty).toBe(!blockedSectionFor("/implantacao/imovel", role));
    expect(access.canManageOwner).toBe(!blockedSectionFor("/proprietarios/titular", role));
    if (role === "finance" || role === "super_admin")
      expect(blockedSectionFor("/financeiro/repasses", role)).toBeNull();
    if (role === "admin") expect(blockedSectionFor("/financeiro/repasses", role)).not.toBeNull();
  });

  it("fecha as ações sem perfil ativo", () => {
    const denied = { canOpenProperty: false, canManageOwner: false, canImportOwners: false };
    expect(ownerActionAccess(null)).toEqual(denied);
    expect(ownerActionAccess({ role: "super_admin", active: false })).toEqual(denied);
  });
});
