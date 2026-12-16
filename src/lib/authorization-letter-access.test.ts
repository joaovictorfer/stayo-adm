import { describe, expect, it, vi } from "vitest";
import { requireLetterProject } from "./authorization-letter-access.server";

const id = "11111111-1111-4111-a111-111111111111";
const project = { id, code: "IMP-TESTE" };

function fakeDb(allowed: boolean | null, visible = true, error = false) {
  const rpc = vi.fn().mockResolvedValue({ data: allowed, error });
  const maybeSingle = vi.fn().mockResolvedValue({ data: visible ? project : null, error: null });
  const eq = vi.fn(() => ({ maybeSingle }));
  const from = vi.fn(() => ({ select: () => ({ eq }) }));
  const db = { rpc, from } as unknown as Parameters<typeof requireLetterProject>[0];
  return { db, rpc, from, eq };
}

describe("acesso aos dados da carta e à geração", () => {
  it.each([false, null])(
    "recusa papel ausente (%s) antes de consultar a ficha",
    async (allowed) => {
      const { db, from } = fakeDb(allowed);
      await expect(requireLetterProject(db, id)).rejects.toThrow("restrita");
      expect(from).not.toHaveBeenCalled();
    },
  );

  it("recusa leitura com erro mesmo quando há dados em cache", async () => {
    const { db, from } = fakeDb(true, true, true);
    await expect(requireLetterProject(db, id)).rejects.toThrow("restrita");
    expect(from).not.toHaveBeenCalled();
  });

  it("recusa acesso a outra ficha sem visibilidade", async () => {
    const { db, eq } = fakeDb(true, false);
    await expect(requireLetterProject(db, id)).rejects.toThrow("indisponível");
    expect(eq).toHaveBeenCalledWith("id", id);
  });

  it("mantém os papéis autorizados e exige a ficha acessível", async () => {
    const { db, rpc, from, eq } = fakeDb(true);
    await expect(requireLetterProject(db, id)).resolves.toEqual(project);
    expect(rpc).toHaveBeenCalledWith("has_admin_role", {
      roles: ["super_admin", "admin", "commercial", "operations"],
    });
    expect(from).toHaveBeenCalledWith("implementation_projects");
    expect(eq).toHaveBeenCalledWith("id", id);
  });
});
