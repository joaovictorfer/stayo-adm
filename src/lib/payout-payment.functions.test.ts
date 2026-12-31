import { describe, expect, it, vi } from "vitest";
import { initialForm, type MonthSource } from "./payout-month-document";

const { readMonthlyAudit, readRevision, sourceFor } = vi.hoisted(() => ({
  readMonthlyAudit: vi.fn(),
  readRevision: vi.fn(async (): Promise<unknown> => null),
  sourceFor: vi.fn(),
}));
vi.mock("./payout-archive.server", () => ({ readRevision }));
vi.mock("./payout-month-document.server", async (original) => ({
  ...(await original<typeof import("./payout-month-document.server")>()),
  sourceFor,
}));
vi.mock("./stayo-central/payout-audit.server", () => ({ readMonthlyAudit }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      middleware: () => builder,
      inputValidator: () => builder,
      handler: (handler: unknown) => handler,
    };
    return builder;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({ setResponseHeader: vi.fn() }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/property-label", () => ({
  propertyLabel: (property: { unit?: string }) => property.unit ?? "Imóvel simulado",
}));
vi.mock("./stayo-central/sync.server", () => ({ gate: vi.fn(), checkPayoutLink: vi.fn() }));
vi.mock("./payout-pix", () => ({
  buildPayoutPix: vi.fn(() => "pix-simulado"),
  payoutPixReference: vi.fn(() => ({ txid: "SIMULADO", description: "SIMULADO" })),
  receiptMime: vi.fn(() => "image/png"),
  receiptLimit: 10485760,
}));
vi.mock("./pdf/payout-receipt-pdf", () => ({ validateReceiptDocument: vi.fn() }));

import { preparePayoutPayment, finalizePayoutPayment } from "./payout-payment.functions";
import { writeFinanceContractMarker } from "./finance-contract-version";
import { checkPayoutLink } from "./stayo-central/sync.server";
import { validateReceiptDocument } from "./pdf/payout-receipt-pdf";

const implementationId = "11111111-1111-4111-8111-111111111111";
const requestId = "44444444-4444-4444-8444-444444444444";
const owner = "22222222-2222-4222-8222-222222222222";
const core = "55555555-5555-4555-8555-555555555555";
const reservation = (
  missing_amounts: string[] = [],
  notes: string | null = writeFinanceContractMarker(null, true),
) => ({
  payout_flow: "stayo",
  checkin_date: "2026-10-05",
  gross_cents: 100000,
  cleaning_cents: 0,
  platform_fee_cents: 0,
  owner_direct_cents: 0,
  missing_amounts,
  central_reservation_id: "33333333-3333-4333-8333-333333333333",
  notes,
});
const financialContext = (reservations = [reservation()]) => ({
  fee: 20,
  reservations,
  expenses: [],
  transfers: [],
  recipient: { name: "Titular simulado" },
});

describe("bloqueio no servidor antes de preparar ou confirmar Pix", () => {
  it("não chama a preparação quando a apuração está incompleta", async () => {
    const rpc = vi.fn(async (name: string) =>
      name === "admin_payout_context"
        ? { data: financialContext([reservation(["gross"])]), error: null }
        : { data: null, error: null },
    );
    const handler = preparePayoutPayment as unknown as (input: unknown) => Promise<unknown>;
    await expect(
      handler({
        data: { implementationId, competence: "2026-10" },
        context: { supabase: { rpc } },
      }),
    ).rejects.toThrow("incompleto");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).not.toHaveBeenCalledWith("admin_prepare_payout", expect.anything());
  });

  it("não confirma nem envia comprovante quando a origem legada não foi conciliada", async () => {
    const rpc = vi.fn(async (name: string) => {
      if (name === "has_admin_role") return { data: true, error: null };
      if (name === "admin_payout_context")
        return { data: financialContext([reservation([], null)]), error: null };
      return { data: null, error: null };
    });
    const supabase = {
      rpc,
      from: () => ({
        select: () => ({
          eq: () => ({
            single: async () => ({
              data: {
                id: requestId,
                implementation_id: implementationId,
                competence: "2026-10",
                transfer_id: null,
                created_by: "simulated-admin",
              },
              error: null,
            }),
          }),
        }),
      }),
    };
    const form = new FormData();
    form.set("requestId", requestId);
    form.set("amount", "80000");
    form.set("paidOn", "2026-11-10");
    form.set("confirmed", "true");
    form.set("file", new File([new Uint8Array([1])], "simulado.png", { type: "image/png" }));
    const handler = finalizePayoutPayment as unknown as (input: unknown) => Promise<unknown>;
    await expect(
      handler({ data: form, context: { supabase, userId: "simulated-admin" } }),
    ).rejects.toThrow("integração anterior");
    expect(rpc).not.toHaveBeenCalledWith("admin_finalize_payout", expect.anything());
  });
});

describe("validação independente da taxa para Pix", () => {
  const prepare = preparePayoutPayment as unknown as (input: unknown) => Promise<unknown>;
  const finalize = finalizePayoutPayment as unknown as (input: unknown) => Promise<unknown>;
  const data = { implementationId, competence: "2026-10" };
  const ready = { implementationId, state: "ready", balance: 80000 };
  function db(fee: number | null, snapshot = financialContext(), amount = 80000) {
    const rpc = vi.fn(async (name: string) => {
      if (name === "has_admin_role") return { data: true, error: null };
      if (name === "admin_payout_context") return { data: snapshot, error: null };
      if (name === "admin_prepare_payout")
        return {
          data: {
            id: requestId,
            implementation_id: implementationId,
            competence: data.competence,
            amount_cents: amount,
            snapshot,
          },
          error: null,
        };
      throw new Error("RPC inesperada");
    });
    const from = (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: fee === null ? null : { administration_fee: fee },
            error: null,
          }),
          single: async () => ({
            data:
              table === "payout_payment_requests"
                ? {
                    implementation_id: implementationId,
                    competence: data.competence,
                    amount_cents: amount,
                    created_by: "admin",
                  }
                : { unit: "Teste", owner_id: owner, core_property_id: core, status: "ativo" },
            error: null,
          }),
        }),
      }),
    });
    return { rpc, from };
  }

  it("bloqueia os 20% substituídos pela RPC quando a ficha não existe", async () => {
    const supabase = db(null);
    await expect(prepare({ data, context: { supabase } })).rejects.toThrow("taxa de administração");
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
  });

  it("não gera Pix com saldo diferente do relatório por exceção histórica", async () => {
    const special = reservation([], writeFinanceContractMarker("[admin-pct:25]", true));
    const supabase = db(20, financialContext([special]));
    await expect(prepare({ data, context: { supabase } })).rejects.toThrow("diverge");
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
  });

  it("recusa valor divergente retornado pela preparação", async () => {
    readMonthlyAudit.mockResolvedValueOnce([ready]);
    const supabase = db(20, financialContext(), 75000);
    await expect(prepare({ data, context: { supabase } })).rejects.toThrow("mudou");
  });

  it("mantém o Pix com taxa confirmada e não devolve reservas internas", async () => {
    readMonthlyAudit.mockResolvedValueOnce([{ ...ready, balance: 75000 }]);
    const supabase = db(25, { ...financialContext(), fee: 25 }, 75000);
    const result = await prepare({ data, context: { supabase } });
    expect(readMonthlyAudit).toHaveBeenCalledWith(supabase, data.competence);
    expect(result).toMatchObject({ code: "pix-simulado", request: { amount_cents: 75000 } });
    expect(result).not.toHaveProperty("request.snapshot.reservations");
  });

  function archive() {
    const item = {
      code: "RSV-00001",
      channel: "airbnb",
      arrival: "2026-10-05",
      departure: "2026-10-07",
    };
    const source: MonthSource = {
      implementationId,
      owner,
      core,
      month: data.competence,
      property: "Teste",
      status: "ativo",
      fee: 20,
      mode: "day10_report",
      expenses: [],
      transfers: [],
      pixOpen: false,
      rows: [
        {
          ...item,
          id: requestId,
          origin: reservation().central_reservation_id,
          parent: null,
          item: false,
          revision: "1",
          pct: null,
          gross: 100000,
          cleaning: 0,
          platform: 0,
          netted: false,
          direct: 0,
          fixed: false,
          excluded: false,
          issues: [],
          pendingIdentity: false,
          locked: false,
        },
      ],
    };
    const at = "2026-11-01T00:00:00.000Z";
    const report = {
      property: source.property,
      month: source.month,
      version: 2,
      closedAt: at,
      preliminary: false,
      lines: [{ ...item, pct: 20, net: 100000, fee: 20000, share: 80000, received: 0 }],
      expenses: 0,
      transfers: 0,
      balance: 80000,
    };
    return {
      revision: 2,
      payload: {
        action: "close",
        at,
        actor: requestId,
        source,
        form: initialForm(source),
        report,
        versions: [2],
      },
    };
  }

  it("aceita a revisão íntegra mesmo com campos desserializados em outra ordem", async () => {
    const supabase = db(20);
    const saved = archive();
    readMonthlyAudit.mockResolvedValueOnce([ready]);
    readRevision.mockResolvedValueOnce(saved);
    sourceFor.mockResolvedValueOnce({
      source: Object.fromEntries(Object.entries(saved.payload.source).reverse()),
    });
    await expect(prepare({ data, context: { supabase } })).resolves.toMatchObject({
      code: "pix-simulado",
    });
    expect(readRevision).toHaveBeenCalledWith(supabase, implementationId, data.competence);
  });

  it.each([
    "save",
    "reopen",
    "preliminary",
    "malformed",
    "adjusted",
    "property",
    "month",
    "owner",
    "core",
    "version",
    "line",
    "balance",
    "access",
  ])("recusa a revisão incompatível antes da preparação (%s)", async (kind) => {
    const supabase = db(20);
    const saved = archive();
    const { source, report, form } = saved.payload;
    switch (kind) {
      case "save":
      case "reopen":
        saved.payload.action = kind;
        break;
      case "preliminary":
        report.preliminary = true;
        break;
      case "adjusted":
        form.rows[0]!.extra = 1;
        form.rows[0]!.cleaning = 1;
        form.reason = "ajuste com mesmo saldo";
        break;
      case "property":
        source.implementationId = requestId;
        break;
      case "month":
        report.month = "2026-11";
        break;
      case "owner":
        source.owner = requestId;
        break;
      case "core":
        source.core = requestId;
        break;
      case "version":
        saved.revision++;
        break;
      case "line":
        report.lines[0]!.net++;
        break;
      case "balance":
        report.balance++;
        break;
    }
    readMonthlyAudit.mockResolvedValueOnce([ready]);
    sourceFor.mockResolvedValue({ source });
    if (kind === "access") readRevision.mockRejectedValueOnce(new Error("segredo"));
    else
      readRevision.mockResolvedValueOnce(
        kind === "malformed" ? { revision: 1, payload: {} } : saved,
      );
    await expect(prepare({ data, context: { supabase } })).rejects.toThrow(/Pix/);
    expect(supabase.rpc).not.toHaveBeenCalledWith("admin_prepare_payout", expect.anything());
  });

  it("bloqueia a baixa antes do arquivo se uma reserva mudou sem alterar o saldo", async () => {
    const supabase = db(20);
    const saved = archive();
    const current = archive().payload.source;
    current.pixOpen = true;
    current.rows[0]!.revision = "2";
    sourceFor.mockResolvedValueOnce({ source: current });
    readRevision.mockResolvedValueOnce(saved);
    readMonthlyAudit.mockResolvedValueOnce([ready]);
    const file = { arrayBuffer: vi.fn() };
    await expect(
      finalize({
        data: { requestId, amount: 80000, file },
        context: { supabase, userId: "admin" },
      }),
    ).rejects.toThrow("diverge");
    expect(file.arrayBuffer).not.toHaveBeenCalled();
    expect(supabase.rpc).not.toHaveBeenCalledWith("admin_finalize_payout", expect.anything());
  });

  it("permite conferir o comprovante quando só o indicador de Pix em aberto mudou", async () => {
    const supabase = db(20);
    const saved = archive();
    sourceFor.mockResolvedValueOnce({ source: { ...saved.payload.source, pixOpen: true } });
    readRevision.mockResolvedValueOnce(saved);
    readMonthlyAudit.mockResolvedValueOnce([ready]);
    const file = { arrayBuffer: vi.fn().mockRejectedValue(new Error("Leitura simulada")) };
    await expect(
      finalize({
        data: { requestId, amount: 80000, file },
        context: { supabase, userId: "admin" },
      }),
    ).rejects.toThrow("Leitura simulada");
    expect(file.arrayBuffer).toHaveBeenCalledOnce();
    expect(supabase.rpc).not.toHaveBeenCalledWith("admin_finalize_payout", expect.anything());
  });

  it.each([
    { label: "ficha ausente", items: [] },
    { label: "outro imóvel", items: [{ ...ready, implementationId: requestId }] },
    { label: "duplicidade", items: [ready, ready] },
    { label: "pendência", items: [{ ...ready, state: "review" }] },
  ])("bloqueia a preparação por $label na conferência", async ({ items }) => {
    const supabase = db(20);
    readMonthlyAudit.mockResolvedValueOnce(items);
    await expect(prepare({ data, context: { supabase } })).rejects.toThrow("pendências");
    expect(supabase.rpc).not.toHaveBeenCalledWith("admin_prepare_payout", expect.anything());
  });

  it("não prepara o Pix ao divergir um centavo na conferência", async () => {
    const supabase = db(20);
    readMonthlyAudit.mockResolvedValueOnce([{ ...ready, balance: 80001 }]);
    await expect(prepare({ data, context: { supabase } })).rejects.toThrow("saldo diverge");
    expect(supabase.rpc).not.toHaveBeenCalledWith("admin_prepare_payout", expect.anything());
  });

  it("oculta detalhes da falha de leitura e não prepara o Pix", async () => {
    const supabase = db(20);
    readMonthlyAudit.mockRejectedValueOnce(new Error("detalhes internos"));
    await expect(prepare({ data, context: { supabase } })).rejects.toThrow(
      /^Não foi possível conferir o mês no ADM e no Guia\. Tente novamente\.$/,
    );
    expect(supabase.rpc).not.toHaveBeenCalledWith("admin_prepare_payout", expect.anything());
  });

  it("refaz a conferência após validar o vínculo e barra a baixa se o mês mudou", async () => {
    const supabase = db(20);
    const context = { supabase, userId: "admin" };
    vi.clearAllMocks();
    readMonthlyAudit
      .mockResolvedValueOnce([ready])
      .mockResolvedValueOnce([{ ...ready, balance: 79999 }]);
    await prepare({ data, context });
    const file = { arrayBuffer: vi.fn() };
    await expect(finalize({ data: { requestId, amount: 80000, file }, context })).rejects.toThrow(
      "saldo diverge",
    );
    expect(readMonthlyAudit).toHaveBeenCalledTimes(2);
    expect(readMonthlyAudit).toHaveBeenLastCalledWith(supabase, data.competence);
    expect(vi.mocked(checkPayoutLink).mock.invocationCallOrder[1]).toBeLessThan(
      readMonthlyAudit.mock.invocationCallOrder[1]!,
    );
    expect(file.arrayBuffer).not.toHaveBeenCalled();
    expect(validateReceiptDocument).not.toHaveBeenCalled();
    expect(supabase.rpc).not.toHaveBeenCalledWith("admin_finalize_payout", expect.anything());
  });

  it("reconfere a ficha antes de anexar o comprovante de uma solicitação antiga", async () => {
    const supabase = db(null);
    const form = new FormData();
    form.set("requestId", requestId);
    await expect(finalize({ data: form, context: { supabase, userId: "admin" } })).rejects.toThrow(
      "taxa de administração",
    );
    expect(supabase.rpc).not.toHaveBeenCalledWith("admin_finalize_payout", expect.anything());
  });
});
