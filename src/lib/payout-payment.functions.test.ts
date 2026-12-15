import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start", () => ({ createServerFn: () => {
  const builder = { middleware: () => builder, inputValidator: () => builder, handler: (handler: unknown) => handler };
  return builder;
} }));
vi.mock("@tanstack/react-start/server", () => ({ setResponseHeader: vi.fn() }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/property-label", () => ({ propertyLabel: (property: { unit?: string }) => property.unit ?? "Imóvel simulado" }));
vi.mock("./payout-pix", () => ({ buildPayoutPix: vi.fn(() => "pix-simulado"), payoutPixReference: vi.fn(() => ({ txid: "SIMULADO", description: "SIMULADO" })), receiptMime: vi.fn(() => "image/png"), receiptLimit: 10485760 }));
vi.mock("./pdf/payout-receipt-pdf", () => ({ validateReceiptDocument: vi.fn() }));

import { preparePayoutPayment, finalizePayoutPayment } from "./payout-payment.functions";
import { writeFinanceContractMarker } from "./finance-contract-version";

const implementationId = "11111111-1111-4111-8111-111111111111";
const requestId = "44444444-4444-4444-8444-444444444444";
const reservation = (missing_amounts: string[] = [], notes: string | null = writeFinanceContractMarker(null, true)) => ({ payout_flow: "stayo", checkin_date: "2026-10-05", gross_cents: 100000, cleaning_cents: 0, platform_fee_cents: 0, owner_direct_cents: 0, missing_amounts, central_reservation_id: "33333333-3333-4333-8333-333333333333", notes });
const financialContext = (reservations = [reservation()]) => ({ fee: 20, reservations, expenses: [], transfers: [], recipient: { name: "Titular simulado" } });

const released = {
  data: {
    active: false,
    implementation_ids: [],
    core_property_ids: [],
    reservation_ids: [],
    central_reservation_ids: [],
    task_ids: [],
  },
  error: null,
};

describe("bloqueio no servidor antes de preparar ou confirmar Pix", () => {
  it("interrompe antes da apuração se o banco ainda não tem a RPC financeira", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: "PGRST202" } }));
    const handler = preparePayoutPayment as unknown as (input: unknown) => Promise<unknown>;
    await expect(
      handler({
        data: { implementationId, competence: "2026-10" },
        context: { supabase: { rpc } },
      }),
    ).rejects.toThrow("verificar os vínculos");
    expect(rpc.mock.calls).toEqual([["c1_financial_scope"]]);
  });

  it("não chama a preparação quando a apuração está incompleta", async () => {
    const rpc = vi.fn(async (name: string) => {
      if (name === "c1_financial_scope") return released;
      if (name === "admin_payout_context")
        return { data: financialContext([reservation(["gross"])]), error: null };
      throw new Error("RPC inesperada");
    });
    const handler = preparePayoutPayment as unknown as (input: unknown) => Promise<unknown>;
    await expect(handler({ data: { implementationId, competence: "2026-10" }, context: { supabase: { rpc } } })).rejects.toThrow("incompleto");
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      "c1_financial_scope",
      "admin_payout_context",
    ]);
    expect(rpc).not.toHaveBeenCalledWith("admin_prepare_payout", expect.anything());
  });

  it("não confirma nem envia comprovante quando a origem legada não foi conciliada", async () => {
    const rpc = vi.fn(async (name: string) => {
      if (name === "c1_financial_scope") return released;
      if (name === "has_admin_role") return { data: true, error: null };
      if (name === "admin_payout_context") return { data: financialContext([reservation([], null)]), error: null };
      return { data: null, error: null };
    });
    const supabase = { rpc, from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { id: requestId, implementation_id: implementationId, competence: "2026-10", transfer_id: null, created_by: "simulated-admin" }, error: null }) }) }) }) };
    const form = new FormData(); form.set("requestId", requestId); form.set("amount", "80000"); form.set("paidOn", "2026-11-10"); form.set("confirmed", "true"); form.set("file", new File([new Uint8Array([1])], "simulado.png", { type: "image/png" }));
    const handler = finalizePayoutPayment as unknown as (input: unknown) => Promise<unknown>;
    await expect(handler({ data: form, context: { supabase, userId: "simulated-admin" } })).rejects.toThrow("integração anterior");
    expect(rpc).not.toHaveBeenCalledWith("admin_finalize_payout", expect.anything());
  });
});
