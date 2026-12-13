import { describe, expect, it } from "vitest";

import {
  buildGuidedDraftInput,
  flushGuidedDraft,
  type GuidedDraftQueue,
  guidedOptionsFromVersion,
  guidedProposalIssue,
  includedProposalItems,
  optionFromTemplate,
  proposalServiceSummary,
} from "./guided-proposal";
import { PROPOSAL_ITEM_TEMPLATES } from "../config/proposal-item-templates";
import type { CommercialProposalVersion } from "../types/commercial-proposal";

const version = (patch: Partial<CommercialProposalVersion> = {}): CommercialProposalVersion => ({
  id: "proposal-1",
  implementationId: "implementation-1",
  version: 1,
  status: "draft",
  items: [],
  total: 0,
  draftResponsibilities: ["STAYO: Preparar o anúncio"],
  requiredSignatories: [{ label: "Titular", role: "Proprietário titular" }],
  draftItemOptions: [],
  draftPartnershipObject: "Objeto preservado",
  snapshot: null,
  draftRevision: 3,
  publishedAt: null,
  publishedBy: null,
  acceptedAt: null,
  acceptedName: null,
  createdAt: "2026-09-27T00:00:00.000Z",
  updatedAt: "2026-09-27T00:00:00.000Z",
  ...patch,
});

describe("proposta guiada", () => {
  it("cria uma cópia independente do modelo oficial", () => {
    const option = optionFromTemplate(PROPOSAL_ITEM_TEMPLATES[0]!);
    option.scope?.push("Alteração local");
    expect(PROPOSAL_ITEM_TEMPLATES[0]?.scope).not.toContain("Alteração local");
  });

  it("preserva opções personalizadas e dados avançados do rascunho", () => {
    const options = [
      { ...optionFromTemplate(PROPOSAL_ITEM_TEMPLATES[0]!), unitValue: 725 },
      {
        description: "Serviço especial",
        quantity: 1,
        unitValue: 90,
        discount: 0,
        included: false,
        optional: true,
      },
    ];
    const current = version({ draftItemOptions: options });
    expect(guidedOptionsFromVersion(current)).toEqual(
      options.map((item) => ({
        ...item,
        details: item.details ?? "",
        scope: item.scope ?? [],
      })),
    );

    const input = buildGuidedDraftInput({
      implementationId: "implementation-1",
      version: current,
      options,
      commandId: "command-1",
    });
    expect(input.items).toHaveLength(1);
    expect(input.items[0]?.unitValue).toBe(725);
    expect(input.itemOptions).toHaveLength(2);
    expect(input.partnershipObject).toBe("Objeto preservado");
    expect(input.responsibilities).toEqual(["STAYO: Preparar o anúncio"]);
    expect(input.requiredSignatories).toHaveLength(1);
  });

  it("aponta precisamente a ausência do serviço obrigatório", () => {
    expect(guidedProposalIssue([])).toBe("Falta adicionar ao menos um serviço.");
    expect(guidedProposalIssue([optionFromTemplate(PROPOSAL_ITEM_TEMPLATES[0]!)])).toBeNull();
  });

  it("calcula apenas serviços selecionados", () => {
    const selected = optionFromTemplate(PROPOSAL_ITEM_TEMPLATES[0]!);
    const excluded = { ...optionFromTemplate(PROPOSAL_ITEM_TEMPLATES[1]!), included: false };
    expect(includedProposalItems([selected, excluded])).toHaveLength(1);
    expect(proposalServiceSummary([selected, excluded])).toEqual({
      count: 1,
      labels: ["Implantação"],
    });
  });
});

describe("gravação de serviços da jornada", () => {
  const option = optionFromTemplate(PROPOSAL_ITEM_TEMPLATES[0]!);

  it("preserva pagamento e data ao restaurar itens antigos, inclusive sem opções", () => {
    const paid = { ...option, paid: true, paidAt: "2026-12-01" };
    const current = version({ items: [{ ...paid, total: paid.unitValue }] });
    const options = guidedOptionsFromVersion(current);
    const draft = buildGuidedDraftInput({
      implementationId: current.implementationId,
      version: current,
      options,
      commandId: "gravar-1",
    });
    for (const items of [options, draft.items, draft.itemOptions]) {
      expect(items?.[0]).toMatchObject({ paid: true, paidAt: paid.paidAt });
    }
  });

  it.each([
    { description: " " },
    { quantity: 0 },
    { discount: 501 },
    { unitValue: Number.NaN },
    { unitValue: -1 },
    { paid: false, paidAt: "2026-12-01" },
    { paid: true, paidAt: "2026-02-30" },
    { pricing: "conditional" as const },
    { pricing: "optional" as const },
    { pricing: "tbd" as const },
    { included: false },
  ])("impede salvar dados inconsistentes %j", (invalid) => {
    expect(guidedProposalIssue([{ ...option, ...invalid }])).toBeTruthy();
  });

  it("não salva pela simples navegação", async () => {
    const queue = { source: version(), pending: null, running: null };
    await flushGuidedDraft(queue, async () => {
      throw new Error("gravação inesperada");
    });
    expect(queue.source.draftRevision).toBe(3);
  });

  it("serializa cliques concorrentes, conserva a edição mais recente e usa a revisão devolvida", async () => {
    const queue: GuidedDraftQueue = { source: null, pending: [option], running: null };
    const calls: Array<[number | null, number]> = [];
    const save = async (source: CommercialProposalVersion | null, items: typeof queue.pending) => {
      calls.push([source?.draftRevision ?? null, items![0]!.unitValue]);
      return version({ draftRevision: (source?.draftRevision ?? 0) + 1 });
    };
    const first = flushGuidedDraft(queue, save);
    queue.pending = [{ ...option, unitValue: 720 }];
    await Promise.all([first, flushGuidedDraft(queue, save)]);
    expect(calls).toEqual([
      [null, 500],
      [1, 720],
    ]);
    expect(queue.pending).toBeNull();
    expect(queue.source?.draftRevision).toBe(2);
    expect(queue.running).toBeNull();
  });

  it("preserva a seleção inválida feita durante a gravação, bloqueia avanço e permite corrigir", async () => {
    const queue: GuidedDraftQueue = { source: version(), pending: [option], running: null };
    const saving = flushGuidedDraft(queue, async () => version({ draftRevision: 4 }));
    queue.pending = [{ ...option, included: false }];
    await expect(saving).rejects.toThrow("Falta adicionar");
    expect(queue.pending[0]?.included).toBe(false);
    expect(queue.running).toBeNull();
    queue.pending = [option];
    await flushGuidedDraft(queue, async (source) => {
      expect(source?.draftRevision).toBe(4);
      return version({ draftRevision: 5 });
    });
    expect(queue.source?.draftRevision).toBe(5);
    expect(queue.pending).toBeNull();
  });

  it("uma falha conserva o rascunho e a revisão original para tentar de novo", async () => {
    const queue: GuidedDraftQueue = { source: version(), pending: [option], running: null };
    await expect(
      flushGuidedDraft(queue, async () => {
        throw new Error("Conflito");
      }),
    ).rejects.toThrow("Conflito");
    expect(queue.pending).toEqual([option]);
    expect(queue.source?.draftRevision).toBe(3);
    expect(queue.running).toBeNull();
  });
});
