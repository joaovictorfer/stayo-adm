import { describe, it, expect } from "vitest";
import { calendarIssueBlocker } from "./readiness";
const owner = { id: "local", coreOwnerId: "titular", lifecycleStatus: "ativo" } as const;
const first = {
  id: "ficha",
  code: "IMP-00300",
  ownerId: owner.id,
  coreOwnerId: owner.coreOwnerId,
  corePropertyId: "A",
  status: "ativo",
  operationalStatus: "operacao",
} as const;
const second = { ...first, id: "outra", code: "IMP-00301", corePropertyId: "B" };
describe("Emissão para a carteira completa", () => {
  it("permite solicitar a conferência com dois imóveis e prospect sem imóvel", () => {
    expect(
      calendarIssueBlocker(owner, [
        first,
        second,
        {
          ...first,
          id: "nova",
          status: "prospect",
          operationalStatus: "implantacao",
          corePropertyId: null,
        },
      ]),
    ).toBeNull();
  });
  it("não emite sem consulta, imóvel ou titular", () => {
    expect(calendarIssueBlocker(owner, undefined)).toBeTruthy();
    expect(calendarIssueBlocker(owner, [])).toBeTruthy();
    expect(calendarIssueBlocker({ ...owner, coreOwnerId: null }, [first])).toBeTruthy();
  });
  it.each(["IMP-00007", "IMP-00015", "IMP-00023", "IMP-00024"])(
    "retém toda a carteira com %s",
    (code) => {
      expect(calendarIssueBlocker(owner, [first, { ...second, code }])).toContain(
        "Vínculo em revisão",
      );
    },
  );
  it.each([
    { status: "pausado" },
    { operationalStatus: "implantacao" },
    { operationalStatus: "nao_classificado" },
    { ownerId: "outro" },
    { corePropertyId: null },
    { corePropertyId: "A" },
    { coreOwnerId: null },
    { coreOwnerId: "outro" },
  ] as const)("uma segunda ficha inconsistente barra o conjunto %o", (patch) => {
    expect(calendarIssueBlocker(owner, [first, { ...second, ...patch }])).toBeTruthy();
  });
});
