import { describe, expect, it, vi } from "vitest";
import type { CommercialProposalVersion } from "../../types/commercial-proposal";
import { canCloseDraft, draftSource, draftSourceKey, saveProposalDraft } from "./proposal-draft";

const input = {
  implementationId: "property",
  commandId: "command",
  items: [{ description: "Limpeza", quantity: 1, unitValue: 130, discount: 0, total: 130 }],
  partnershipObject: "Gestão",
  responsibilities: ["Vistoria"],
  requiredSignatories: [{ label: "Titular" }],
};

const draft: CommercialProposalVersion = {
  id: "draft",
  implementationId: input.implementationId,
  version: 3,
  draftRevision: 1,
  status: "draft",
  items: input.items,
  total: 130,
  draftResponsibilities: input.responsibilities,
  requiredSignatories: input.requiredSignatories,
  snapshot: null,
  publishedAt: null,
  publishedBy: null,
  acceptedAt: null,
  acceptedName: null,
  createdAt: "2026-01-01",
  updatedAt: "2026-01-01",
};

function mockApi(versions: CommercialProposalVersion[], saved = draft) {
  return {
    list: vi.fn().mockResolvedValue(versions),
    saveDraft: vi.fn().mockResolvedValue(saved),
    publish: vi.fn(),
  };
}

describe("Saída do editor de propostas", () => {
  it("não confirma uma saída limpa nem libera durante a gravação", () => {
    const confirm = vi.fn(() => true);
    expect(canCloseDraft(false, false, confirm)).toBe(true);
    expect(canCloseDraft(true, true, confirm)).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("permite manter a edição ou confirmar o descarte", () => {
    expect(canCloseDraft(true, false, () => false)).toBe(false);
    expect(canCloseDraft(true, false, () => true)).toBe(true);
  });
});

describe("Gravação interna de propostas", () => {
  it.each(["accepted", "published"] as const)(
    "não envia o ID da versão %s para edição",
    async (status) => {
      const source = Object.freeze({
        ...draft,
        status,
        id: "prior",
        version: 2,
        snapshot: {
          schemaVersion: 1 as const,
          proposalId: "prior",
          implementationId: input.implementationId,
          version: 2,
          opportunity: { code: "test", title: null },
          items: input.items,
          total: 130,
          commercialTerms: [],
          contractConditions: {},
          responsibilities: [],
          content: [],
          requiredSignatories: [],
          publishedAt: draft.createdAt,
        },
      });
      const api = mockApi([source]);
      await saveProposalDraft(api, draftSourceKey(source), source, input);
      expect(api.saveDraft).toHaveBeenCalledWith({
        ...input,
        proposalId: null,
        expectedRevision: null,
      });
      expect(api.publish).not.toHaveBeenCalled();
      api.saveDraft.mockResolvedValueOnce({ ...draft, id: source.id });
      await expect(saveProposalDraft(api, draftSourceKey(source), source, input)).rejects.toThrow(
        "confirmar",
      );
    },
  );

  it("atualiza só o rascunho na revisão carregada", async () => {
    const api = mockApi([draft], { ...draft, draftRevision: 2 });
    await saveProposalDraft(api, draftSourceKey(draft), draft, input);
    expect(api.saveDraft).toHaveBeenCalledWith({
      ...input,
      proposalId: draft.id,
      expectedRevision: 1,
    });
    expect(api.publish).not.toHaveBeenCalled();
  });

  it("não adota silenciosamente a revisão de outra sessão durante uma edição", async () => {
    const api = mockApi([draft]);
    await expect(
      saveProposalDraft(api, draftSourceKey(draft), { ...draft, draftRevision: 2 }, input),
    ).rejects.toThrow("Conflito");
    expect(api.saveDraft).not.toHaveBeenCalled();
  });

  it("interrompe a criação se outra sessão iniciou um rascunho", async () => {
    const api = mockApi([draft]);
    await expect(saveProposalDraft(api, draftSourceKey(null), null, input)).rejects.toThrow(
      "Conflito",
    );
    expect(api.saveDraft).not.toHaveBeenCalled();
  });

  it("não aceita a troca de oportunidade", async () => {
    const api = mockApi([draft]);
    await expect(
      saveProposalDraft(api, draftSourceKey(draft), draft, { ...input, implementationId: "other" }),
    ).rejects.toThrow("Conflito");
    expect(api.saveDraft).not.toHaveBeenCalled();
  });

  it("mantém visível uma falha da RPC sem tentar publicar", async () => {
    const api = mockApi([]);
    api.saveDraft.mockRejectedValueOnce(new Error("sem permissão"));
    await expect(saveProposalDraft(api, draftSourceKey(null), null, input)).rejects.toThrow(
      "sem permissão",
    );
    expect(api.publish).not.toHaveBeenCalled();
  });

  it("não grava uma modalidade que mudaria ao salvar", async () => {
    const api = mockApi([]);
    const items = input.items.map((item) => ({ ...item, pricing: "conditional" as const }));
    await expect(
      saveProposalDraft(api, draftSourceKey(null), null, { ...input, items }),
    ).rejects.toThrow("tipo de valor");
    expect(api.saveDraft).not.toHaveBeenCalled();
  });

  it.each([
    { status: "published" },
    { id: "other" },
    { implementationId: "other" },
    { draftRevision: 1 },
  ] as const)("rejeita confirmação inconsistente %o", async (change) => {
    const api = mockApi([draft], { ...draft, draftRevision: 2, ...change });
    await expect(saveProposalDraft(api, draftSourceKey(draft), draft, input)).rejects.toThrow(
      "confirmar",
    );
    expect(api.publish).not.toHaveBeenCalled();
  });

  it("ignora versões substituídas e usa o rascunho disponível", () => {
    const old = { ...draft, id: "old", status: "superseded" as const };
    expect(draftSource([old])).toBeNull();
    expect(draftSource([old, { ...draft, version: 2 }, draft])).toBe(draft);
  });
});
