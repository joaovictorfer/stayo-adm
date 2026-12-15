import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertPayoutSelectionComplete, payoutReviewBlockers } from "./payout-review";
import type { ReviewScope } from "./c1-review";
import {
  downloadAnnualPayoutPdf,
  downloadConsolidatedPayoutPdfs,
  downloadPayoutPdf,
} from "./pdf/payout-download";
import {
  finalizePayoutPayment,
  preparePayoutPayment,
  listPayoutReceipts,
} from "./payout-payment.functions";
import { startChargePayment, checkChargePayment } from "./charge-payments.functions";
import { actionCharge, readPublicCharge, saveCharge } from "./charges.functions";
import { sendVfOperationalExpense } from "./vf-finance.functions";

const f = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  fetch: vi.fn(),
  upload: vi.fn(),
  createSignedUrl: vi.fn(),
  remove: vi.fn(),
  click: vi.fn(),
  generate: vi.fn(),
}));
vi.mock("@/lib/property-label", () => ({ propertyLabel: () => "Teste" }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      middleware: () => builder,
      inputValidator: () => builder,
      handler: (fn: unknown) => fn,
    };
    return builder;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  setResponseHeader: vi.fn(),
  getRequest: vi.fn(),
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: f.from,
    rpc: f.rpc,
    storage: { from: () => ({ upload: f.upload, remove: f.remove }) },
  },
}));
vi.mock("./api/supabase-client", () => ({ getSupabaseBrowserClient: () => ({ rpc: f.rpc }) }));
vi.mock("./api/token-hash", () => ({ hashToken: async () => "synthetic" }));
vi.mock("./payout-pix", () => ({ receiptMime: () => "image/png", receiptLimit: 1000 }));
vi.mock("./payout-payment-readiness", () => ({ assertPayoutPaymentReady: () => true }));
vi.mock("./pdf/payout-receipt-pdf", () => ({ validateReceiptDocument: vi.fn() }));
vi.mock("./pdf/payout-annual-pdf", () => ({ generateAnnualPayoutPdf: f.generate }));
vi.mock("./pdf/payout-pdf", () => ({ generatePayoutPdf: f.generate }));
vi.mock("./pdf/payout-consolidated-pdf", () => ({ generateConsolidatedPayoutPdf: f.generate }));
vi.mock("./pdf/payout-signature", () => ({ loadDefaultPayoutSignature: vi.fn() }));

const id = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const [a, b, c, d, normal, request, central] = [
  id(1),
  id(2),
  id(3),
  id(4),
  id(5),
  id(6),
  id(7),
] as const;
const scope: ReviewScope = {
  active: true,
  implementation_ids: [a, b],
  core_property_ids: [c, d],
  reservation_ids: [],
  central_reservation_ids: [central],
  task_ids: [],
};
const inactiveScope = {
  active: false,
  implementation_ids: [],
  core_property_ids: [],
  reservation_ids: [],
  central_reservation_ids: [],
  task_ids: [],
};
const context = {
  userId: "tester",
  supabase: {
    rpc: f.rpc,
    from: f.from,
    storage: { from: () => ({ createSignedUrl: f.createSignedUrl }) },
  },
};
const invoke = (handler: unknown, data: unknown) =>
  (handler as (args: unknown) => Promise<unknown>)({ data, context });
const receipt = {
  requestId: request,
  implementationId: normal,
  file: new File(["mock"], "synthetic.png"),
};
const payout = { implementationId: a, competence: "2026-11" };
const dbRow = (data: object) => {
  const one = async () => ({ data, error: null });
  return { select: () => ({ eq: () => ({ single: one, maybeSingle: one }) }) };
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", f.fetch);
  f.rpc.mockImplementation(async (name: string) => {
    if (name === "c1_review_scope") return { data: inactiveScope, error: null };
    if (name === "c1_financial_scope") return { data: scope, error: null };
    if (name === "c1_payout_export_allowed") return { data: true, error: null };
    if (name === "has_admin_role") return { data: true, error: null };
    if (name === "admin_payout_context") return { data: {}, error: null };
    throw new Error("RPC inesperada " + name);
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  expect(f.upload).not.toHaveBeenCalled();
  expect(f.remove).not.toHaveBeenCalled();
  expect(f.createSignedUrl).not.toHaveBeenCalled();
  expect(f.fetch).not.toHaveBeenCalled();
  expect(f.click).not.toHaveBeenCalled();
});

describe("C1 · financeiro sem efeitos externos", () => {
  it.each([a, b])(
    "bloqueia nova solicitação e assinatura de comprovante para %s",
    async (implementationId) => {
      await expect(invoke(preparePayoutPayment, { ...payout, implementationId })).rejects.toThrow(
        "Vínculo em revisão",
      );
      await expect(invoke(listPayoutReceipts, { ...payout, implementationId })).rejects.toThrow(
        "Vínculo em revisão",
      );
      expect(f.rpc).not.toHaveBeenCalledWith("admin_prepare_payout", expect.anything());
    },
  );
  it.each([null, id(9)])(
    "resolve a ficha da solicitação anterior mesmo com transferência %s",
    async (transfer_id) => {
      f.from.mockReturnValue(
        dbRow({ id: request, created_by: "tester", implementation_id: b, transfer_id }),
      );
      await expect(invoke(finalizePayoutPayment, receipt)).rejects.toThrow("Vínculo em revisão");
      expect(f.rpc).not.toHaveBeenCalledWith("admin_finalize_payout", expect.anything());
    },
  );
  it("interrompe o upload se a ativação vence a corrida após validar o arquivo", async () => {
    f.from.mockReturnValue(dbRow({ id: request, created_by: "tester", implementation_id: b }));
    f.rpc.mockImplementation(async (name: string) => {
      switch (name) {
        case "has_admin_role":
          return { data: true, error: null };
        case "admin_payout_context":
          return { data: {}, error: null };
        case "c1_financial_scope":
          return { data: inactiveScope, error: null };
        case "c1_begin_upload":
          return { data: null, error: { message: "Vínculo em revisão" } };
        default:
          throw new Error(name);
      }
    });
    await expect(invoke(finalizePayoutPayment, receipt)).rejects.toThrow("Vínculo em revisão");
    expect(f.rpc).toHaveBeenCalledWith("c1_begin_upload", { p_kind: "receipt", p_id: request });
  });
  it("não publica, desvincula ou desloca uma cobrança em revisão", async () => {
    f.from.mockReturnValue(dbRow({ implementation_id: a }));
    await expect(invoke(actionCharge, { id: request, action: "publish" })).rejects.toThrow(
      "Vínculo em revisão",
    );
    await expect(
      invoke(actionCharge, { id: request, action: "link", implementationId: null }),
    ).rejects.toThrow("Vínculo em revisão");
    await expect(invoke(saveCharge, { id: request, implementationId: normal })).rejects.toThrow(
      "Vínculo em revisão",
    );
    f.from.mockReturnValue(dbRow({ implementation_id: normal }));
    await expect(invoke(saveCharge, { id: request, implementationId: a })).rejects.toThrow(
      "Vínculo em revisão",
    );
    expect(f.rpc).not.toHaveBeenCalledWith("admin_action_stayo_charge", expect.anything());
  });
  it("não revela o motivo ao titular do link nem chama o gateway", async () => {
    f.from.mockReturnValue(
      dbRow({ id: request, implementation_id: b, state: "open", expires_at: "2099-01-01" }),
    );
    await expect(invoke(startChargePayment, { token: "synthetic" })).rejects.toThrow(
      "Link indisponível",
    );
    await expect(invoke(checkChargePayment, { token: "synthetic" })).rejects.toThrow(
      "Link indisponível",
    );
  });
  it("recusa o canal público antes de resolver o token, sem revelar existência ou pagamento", async () => {
    const token = "a".repeat(64);
    for (const handler of [readPublicCharge, startChargePayment, checkChargePayment]) {
      await expect(invoke(handler, { token })).rejects.toThrow(/^Link indisponível\.$/);
    }
    expect(f.from).not.toHaveBeenCalled();
    expect(f.rpc).not.toHaveBeenCalled();
  });
  it.each(["publish", "renew"])(
    "nega %s para não emitir link de cobrança inutilizável",
    async (action) => {
      f.from.mockReturnValue(dbRow({ implementation_id: normal }));
      await expect(invoke(actionCharge, { id: request, revision: 1, action })).rejects.toThrow(
        "Emissão de links de cobrança indisponível.",
      );
      expect(f.rpc).not.toHaveBeenCalledWith("admin_action_stayo_charge", expect.anything());
    },
  );
  it("recusa despesa VF sem origem comprovada ou cuja tarefa aponta à ficha bloqueada", async () => {
    vi.stubEnv("VF_FINANCE_EXPENSES_ENABLED", "true");
    vi.stubEnv("STAYO_WEBHOOK_SECRET", "synthetic");
    const transmit = (external_id: string) =>
      invoke(sendVfOperationalExpense, {
        confirmed: true,
        expense: {
          data: { external_id, kind: "despesa_operacional", property: { external_id: a } },
        },
      });
    await expect(transmit("livre")).rejects.toThrow("Vínculo em revisão");
    f.from.mockImplementation((table: string) =>
      dbRow(
        table === "implementation_projects" ? { id: a } : { implementation_id: a, task_id: id(8) },
      ),
    );
    await expect(transmit(request)).rejects.toThrow("Vínculo em revisão");
    expect(f.from).toHaveBeenCalledWith("op_tasks");
  });
});

describe("C1 · seleção e emissão de PDFs", () => {
  it("identifica pelos dois IDs e pelos dois UUIDs Core sem remover a ficha livre", () => {
    const selected = [
      { id: a, code: "A" },
      { id: b, code: "B" },
      { id: id(11), code: "C", core_property_id: c },
      { id: id(12), code: "D", core_property_id: d },
      { id: normal, code: "E" },
    ];
    expect(payoutReviewBlockers(scope, selected).map((p) => p.code)).toEqual(["A", "B", "C", "D"]);
    expect(payoutReviewBlockers(inactiveScope, selected)).toEqual([]);
    expect(() => assertPayoutSelectionComplete([a, b], [{ id: b }, { id: a }])).not.toThrow();
    for (const list of [[a], [a, normal], [b, b], []]) {
      expect(() =>
        assertPayoutSelectionComplete(
          [a, b],
          list.map((id) => ({ id })),
        ),
      ).toThrow("seleção");
    }
  });
  it.each(["unified", "separate"] as const)(
    "bloqueia o lote misto no formato %s antes da primeira geração",
    async (format) => {
      const sections = [normal, a].map((id) => ({ id, reservations: [] }));
      const batches =
        format === "unified"
          ? [{ properties: sections }]
          : sections.map((section) => ({ properties: [section] }));
      await expect(
        downloadConsolidatedPayoutPdfs([normal, a], payout.competence, batches as never, format),
      ).rejects.toThrow("Vínculo em revisão");
      expect(f.generate).not.toHaveBeenCalled();
    },
  );
  it("reconfere reservas pela chave global nas emissões individuais", async () => {
    const data = { reservations: [{ central_reservation_id: central }] };
    await expect(downloadPayoutPdf(normal, data as never)).rejects.toThrow("Vínculo em revisão");
    await expect(downloadAnnualPayoutPdf(normal, data as never)).rejects.toThrow(
      "Vínculo em revisão",
    );
  });
  it("se a ativação ocorre ao renderizar o último imóvel, não baixa nem o primeiro", async () => {
    const assets = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }));
    vi.stubGlobal("fetch", assets);
    vi.stubGlobal("document", {
      body: { appendChild: vi.fn() },
      createElement: () => ({
        remove: vi.fn(),
        click: f.click,
        getContext: () => ({
          clearRect: vi.fn(),
          fillRect: vi.fn(),
          getImageData: () => ({ data: [0, 0, 0, 0] }),
        }),
      }),
    });
    vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
    f.rpc.mockResolvedValueOnce({ data: inactiveScope, error: null });
    f.generate.mockResolvedValue(new Uint8Array([0]));
    const batches = [normal, b].map((id) => ({ properties: [{ id, reservations: [] }] }));
    await expect(
      downloadConsolidatedPayoutPdfs([normal, b], payout.competence, batches as never, "separate"),
    ).rejects.toThrow("Vínculo em revisão");
    expect(f.generate).toHaveBeenCalledTimes(2);
    expect(f.rpc.mock.calls.map(([name]) => name)).toEqual([
      "c1_financial_scope",
      "c1_payout_export_allowed",
      "c1_financial_scope",
    ]);
  });
});

describe("C1.2 · retomada operacional sem liberação financeira", () => {
  const statement = {
    property: "Unidade sintética",
    propertyCode: "IMP-TESTE",
    competence: "2026-11",
    year: 2026,
    reservations: [],
    expenses: [],
    transfers: [],
  };
  it.each([a, b])("não emite mês nem ano para %s mesmo sem reservas", async (implementationId) => {
    await expect(downloadPayoutPdf(implementationId, statement as never)).rejects.toThrow(
      "Vínculo em revisão",
    );
    await expect(downloadAnnualPayoutPdf(implementationId, statement as never)).rejects.toThrow(
      "Vínculo em revisão",
    );
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.rpc.mock.calls.map(([name]) => name)).toEqual([
      "c1_financial_scope",
      "c1_financial_scope",
    ]);
  });
  it("recusa origem divergente e não transmite os valores ou o arquivo na conferência", async () => {
    f.rpc
      .mockResolvedValueOnce({ data: scope, error: null })
      .mockResolvedValueOnce({ data: false, error: null });
    await expect(
      downloadPayoutPdf(
        normal,
        {
          ...statement,
          expenses: [{ id: id(12), amount_cents: 55 }],
          transfers: [{ id: id(13) }],
        } as never,
        null,
        [{ id: request, name: "Teste", mime: "application/pdf", url: "https://example.invalid/" }],
      ),
    ).rejects.toThrow("Emissão indisponível");
    expect(f.rpc).toHaveBeenCalledWith("c1_payout_export_allowed", {
      p_sections: [
        {
          project: normal,
          code: "IMP-TESTE",
          reservations: [],
          expenses: [id(12)],
          transfers: [id(13)],
          receipts: [request],
        },
      ],
    });
    expect(f.generate).not.toHaveBeenCalled();
  });
  it("não usa a visão operacional se o catálogo financeiro não estiver pronto", async () => {
    f.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } });
    await expect(downloadAnnualPayoutPdf(normal, statement as never)).rejects.toThrow(
      "verificar os vínculos",
    );
    expect(f.generate).not.toHaveBeenCalled();
  });
  it("recusa um caminho de comprovante de outra ficha antes da assinatura", async () => {
    const query = {
      eq: () => query,
      not: () => query,
      order: async () => ({
        error: null,
        data: [{ id: request, transfer_id: id(10), receipt_path: `${a}/${request}/receipt` }],
      }),
    };
    f.from.mockReturnValue({ select: () => query });
    await expect(
      invoke(listPayoutReceipts, { ...payout, implementationId: normal }),
    ).rejects.toThrow("Origem do comprovante");
  });
  it("emite o mensal, o anual e o consolidado da ficha livre com conferência final", async () => {
    const click = vi.fn();
    vi.stubGlobal("fetch", async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }));
    vi.stubGlobal("document", {
      body: { appendChild: vi.fn() },
      createElement: () => ({
        remove: vi.fn(),
        click,
        getContext: () => ({
          clearRect: vi.fn(),
          fillRect: vi.fn(),
          getImageData: () => ({ data: [0, 0, 0, 0] }),
        }),
      }),
    });
    vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
    vi.stubGlobal("URL", { createObjectURL: () => "blob:fixture", revokeObjectURL: vi.fn() });
    f.generate.mockResolvedValue(new Uint8Array([0]));
    vi.useFakeTimers();
    try {
      await downloadPayoutPdf(normal, statement as never);
      await downloadAnnualPayoutPdf(normal, statement as never);
      await downloadConsolidatedPayoutPdfs(
        [normal],
        statement.competence,
        [{ properties: [{ ...statement, id: normal, code: statement.propertyCode }] }] as never,
        "unified",
      );
      expect(click).toHaveBeenCalledTimes(3);
      expect(f.generate).toHaveBeenCalledTimes(3);
      expect(f.rpc.mock.calls.filter(([name]) => name === "c1_payout_export_allowed")).toHaveLength(
        6,
      );
      vi.runAllTimers();
    } finally {
      vi.useRealTimers();
    }
  });
});
