import { describe, expect, it, vi } from "vitest";
import { commercialProposalsApi } from "./commercial-proposals";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("./supabase-client", () => ({
  getSupabaseBrowserClient: () => ({ rpc }),
}));

describe("Leitura de versões comerciais", () => {
  const row = {
    id: "version",
    implementationId: "property",
    status: "draft",
    draftRevision: 1,
    version: 1,
    items: [],
  };

  it("reconhece uma lista vazia e uma versão válida", async () => {
    rpc.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: [row] });
    await expect(commercialProposalsApi.list("property")).resolves.toEqual([]);
    await expect(commercialProposalsApi.list("property")).resolves.toMatchObject([row]);
  });

  it.each([
    { data: null },
    { data: {} },
    { data: [null] },
    { data: [{ ...row, items: null }] },
    { data: [{ ...row, implementationId: "other" }] },
    { data: [{ ...row, status: "unknown" }] },
    { data: [{ ...row, draftRevision: null }] },
  ])("não confunde uma resposta inválida com ausência de proposta %o", async (response) => {
    rpc.mockResolvedValueOnce(response);
    await expect(commercialProposalsApi.list("property")).rejects.toThrow("lista de propostas");
  });

  it("propaga a negativa de acesso", async () => {
    rpc.mockResolvedValueOnce({ data: [], error: new Error("sem permissão") });
    await expect(commercialProposalsApi.list("property")).rejects.toThrow("sem permissão");
  });
});
