import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommercialProposalVersion } from "@/types/commercial-proposal";
import { STAYO_STANDARD } from "../commercial-standard";
import {
  CommercialConflict,
  commercialPreview,
  conditionsQuery,
  publicationDetails,
  publishReviewedConditions,
  saveCommercialDraft,
  type Conditions,
} from "./commercial-conditions";

const api = vi.hoisted(() => ({
  from: vi.fn().mockReturnThis(),
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  maybeSingle: vi.fn(),
  insert: vi.fn().mockReturnThis(),
  update: vi.fn().mockReturnThis(),
  rpc: vi.fn(),
  list: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: api }));
vi.mock("./commercial-proposals", () => ({ commercialProposalsApi: api }));

const id = "imovel-a";
const row = {
  ...STAYO_STANDARD,
  implementation_id: id,
  updated_at: "2026-01-01T00:00:00Z",
  duration_months: 8,
  administration_fee: 15,
  initial_cleaning_fee: 0,
} as Conditions;
const item = { description: "Preparação", quantity: 2, unitValue: 120, discount: 20, total: 220 };
const draft: CommercialProposalVersion = {
  id: "v2",
  implementationId: id,
  version: 2,
  draftRevision: 3,
  draftPartnershipObject: "Objeto novo",
  draftResponsibilities: ["Implantar"],
  requiredSignatories: [{ label: "Proprietário" }],
  items: [item],
  total: item.total,
  status: "draft",
  snapshot: null,
  publishedAt: null,
  publishedBy: null,
  acceptedAt: null,
  acceptedName: null,
  createdAt: "2026-01-02",
  updatedAt: "2026-01-03",
};
const accepted: CommercialProposalVersion = {
  ...draft,
  id: "v1",
  version: 1,
  status: "accepted",
  draftPartnershipObject: null,
  total: 180,
  items: [{ ...item, discount: 60, total: 180 }],
  snapshot: {
    proposalId: "v1",
    implementationId: id,
    version: 1,
    schemaVersion: 1,
    partnershipObject: "Objeto anterior",
    total: 180,
    items: [{ ...item, discount: 60, total: 180 }],
    opportunity: { code: "A", title: null },
    commercialTerms: [],
    responsibilities: [],
    content: [],
    requiredSignatories: [],
    contractConditions: { administrationFee: 20 },
    publishedAt: "2026-01-01",
  },
};
const details = {
  project: { code: "A", nickname: "Apartamento" },
  terms: [],
  blocks: [],
  linen: [],
};
const detailsReads = vi.fn();
const review = () => ({
  ...commercialPreview(id, row, [accepted, draft]),
  commandId: "confirmado",
});

beforeEach(() => {
  vi.clearAllMocks();
  detailsReads.mockReturnValue({ data: [], count: 0, error: null });
  api.from.mockImplementation((table: string) => {
    if (table === "implementation_contract_conditions") return api;
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      neq: vi.fn().mockReturnThis(),
      single: () => ({ data: details.project, error: null }),
      order: (column: string): unknown =>
        column === "display_order" ? query : detailsReads(table),
    };
    return query;
  });
  api.maybeSingle.mockResolvedValue({ data: row, error: null });
  api.list.mockResolvedValue([draft, accepted]);
  api.rpc.mockResolvedValue({
    data: { proposalId: "v2", version: 2, requiresConfirmation: true },
    error: null,
  });
});

describe("ficha comercial interna", () => {
  it("abrir ficha vazia, existente ou sem permissão não grava o padrão", async () => {
    const read = conditionsQuery(id).queryFn;
    api.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    await expect(read()).resolves.toBeNull();
    await expect(read()).resolves.toEqual(row);
    const error = new Error("Sem permissão");
    api.maybeSingle.mockResolvedValueOnce({ data: null, error });
    await expect(read()).rejects.toBe(error);
    await saveCommercialDraft(id, row, {});
    expect(api.insert).not.toHaveBeenCalled();
    expect(api.update).not.toHaveBeenCalled();
    expect(api.rpc).not.toHaveBeenCalled();
  });

  it("grava só o campo editado, preservando zero e condicionando à revisão da ficha", async () => {
    await saveCommercialDraft(id, row, { turnover_cleaning_fee: 0 });
    expect(api.update).toHaveBeenCalledWith({
      turnover_cleaning_fee: 0,
      updated_at: expect.any(String),
    });
    expect(api.eq).toHaveBeenCalledWith("implementation_id", id);
    expect(api.eq).toHaveBeenCalledWith("updated_at", row.updated_at);
    expect(api.rpc).not.toHaveBeenCalled();
  });

  it("não sobrescreve outra implantação, edição concorrente ou ficha que surgiu após a leitura", async () => {
    await expect(saveCommercialDraft("outra", row, { duration_months: 6 })).rejects.toThrow(
      CommercialConflict,
    );
    api.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    await expect(saveCommercialDraft(id, row, { duration_months: 6 })).rejects.toThrow(
      CommercialConflict,
    );
    api.maybeSingle.mockResolvedValueOnce({ data: null, error: { code: "23505" } });
    await expect(saveCommercialDraft(id, null, { duration_months: 6 })).rejects.toThrow(
      CommercialConflict,
    );
    expect(api.insert).toHaveBeenCalledWith({ implementation_id: id, duration_months: 6 });
    expect(api.update).toHaveBeenCalledTimes(1);
  });
});

describe("confirmação da versão comercial", () => {
  it("mantém versão aceita e rascunho separados, inclusive ao apagar o objeto da parceria", () => {
    const preview = review();
    expect(preview.published).toBe(accepted);
    expect(preview.source).toBe(draft);
    expect(preview.partnershipObject).toBe("Objeto novo");
    expect(preview.fee).toBe(220);
    expect(preview.issue).toBe("");
    const cleared = commercialPreview(id, row, [
      { ...draft, draftPartnershipObject: null },
      accepted,
    ]);
    expect(cleared.partnershipObject).toBeNull();
    const noDraft = commercialPreview(id, row, [accepted]);
    expect(noDraft.version).toBe(2);
    expect(noDraft.partnershipObject).toBe("Objeto anterior");
    expect(noDraft.fee).toBe(180);
    expect(api.rpc).not.toHaveBeenCalled();
  });

  it("não confunde desconto integral com ausência de preço", () => {
    const waived = { ...draft, total: 0, items: [{ ...item, total: 0, discount: 240 }] };
    expect(commercialPreview(id, row, [waived])).toMatchObject({ issue: "", fee: 0 });
    const tbd = { ...waived, items: [{ ...item, unitValue: 0, discount: 0, total: 0 }] };
    expect(commercialPreview(id, row, [tbd]).issue).toBeTruthy();
  });

  it("bloqueia valor presumido, revisão incompleta e divergência entre itens e opções", async () => {
    const invalid: CommercialProposalVersion[][] = [
      [],
      [{ ...accepted, items: [] }],
      [{ ...draft, items: [] }, accepted],
      [{ ...draft, total: 1000 }],
      [{ ...draft, items: [{ ...item, quantity: 1 }] }],
      [{ ...draft, implementationId: "outra" }],
      [{ ...accepted, status: "superseded" }],
      [{ ...draft, draftItemOptions: [{ ...item, optional: true, included: true }] }],
    ];
    for (const versions of invalid) {
      const preview = commercialPreview(id, row, versions);
      expect(preview.issue).toBeTruthy();
      await expect(
        publishReviewedConditions({ ...preview, commandId: "bloqueado" }, details),
      ).rejects.toThrow(CommercialConflict);
    }
    expect(commercialPreview(id, null, [draft]).issue).toBeTruthy();
    expect(api.rpc).not.toHaveBeenCalled();
  });

  it("reconfere identidade, revisão, condições e objeto. Falha de leitura impede a RPC", async () => {
    const confirmed = review();
    api.maybeSingle.mockResolvedValueOnce({ data: { ...row, duration_months: 4 }, error: null });
    await expect(publishReviewedConditions(confirmed, details)).rejects.toThrow(CommercialConflict);
    for (const changed of [
      { id: "v3" },
      { draftRevision: 4 },
      { draftPartnershipObject: "Alterado" },
    ]) {
      api.list.mockResolvedValueOnce([{ ...draft, ...changed }, accepted]);
      await expect(publishReviewedConditions(confirmed, details)).rejects.toThrow(
        CommercialConflict,
      );
    }
    api.list.mockRejectedValueOnce(new Error("Indisponível"));
    await expect(publishReviewedConditions(confirmed, details)).rejects.toThrow("Indisponível");
    expect(api.rpc).not.toHaveBeenCalled();
  });

  it("relê as demais partes da versão e bloqueia mudança ou lista incompleta", async () => {
    const confirmed = review();
    const changed = { ...details, project: { ...details.project, nickname: "Outro" } };
    await expect(publishReviewedConditions(confirmed, changed)).rejects.toThrow(CommercialConflict);
    detailsReads.mockReturnValueOnce({ data: [], count: 2, error: null });
    await expect(publishReviewedConditions(confirmed, details)).rejects.toThrow(
      "Dados incompletos",
    );
    detailsReads.mockImplementation((table) =>
      table === "implementation_supply_items"
        ? {
            data: [
              { name: "Lençol", required_qty: 5, existing_qty: 2, unit_cost: 50 },
              { name: "Toalha", required_qty: 2, existing_qty: 2, unit_cost: 25 },
            ],
            count: 2,
            error: null,
          }
        : { data: [], count: 0, error: null },
    );
    const updated = await publicationDetails(id);
    expect(updated.linen).toEqual([{ name: "Lençol", qty: 3, unitCost: 50 }]);
    await expect(publishReviewedConditions(confirmed, details)).rejects.toThrow(CommercialConflict);
    expect(api.rpc).not.toHaveBeenCalled();
  });

  it("só envia o comando confirmado à RPC versionada e mantém o identificador em nova tentativa", async () => {
    const confirmed = review();
    api.rpc.mockRejectedValueOnce(new Error("Falha de rede"));
    await expect(publishReviewedConditions(confirmed, details)).rejects.toThrow("Falha de rede");
    await expect(publishReviewedConditions(confirmed, details)).resolves.toMatchObject({
      version: 2,
      requiresConfirmation: true,
    });
    for (const call of api.rpc.mock.calls) {
      expect(call).toEqual([
        "admin_publish_conditions",
        { p_data: { implementationId: id, commandId: "confirmado" } },
      ]);
    }
    expect(api.rpc).toHaveBeenCalledTimes(2);
  });

  it("não trata resposta de outra versão como êxito nem presume aceite no replay", async () => {
    api.rpc.mockResolvedValueOnce({
      data: { version: 3, proposalId: "v3", requiresConfirmation: true },
      error: null,
    });
    await expect(publishReviewedConditions(review(), details)).rejects.toThrow(CommercialConflict);
    api.rpc.mockResolvedValueOnce({
      data: { version: 2, proposalId: "v2", replayed: true },
      error: null,
    });
    expect(await publishReviewedConditions(review(), details)).toEqual({
      version: 2,
      replayed: true,
      requiresConfirmation: undefined,
    });
  });
});
