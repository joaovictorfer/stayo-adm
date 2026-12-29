import { describe, expect, it, vi } from "vitest";

const { readMonthlyAudit } = vi.hoisted(() => ({ readMonthlyAudit: vi.fn() }));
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
                : { unit: "Teste", owner_id: "synthetic", status: "ativo" },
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
