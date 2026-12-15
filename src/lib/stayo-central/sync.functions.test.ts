import { beforeEach, describe, expect, it, vi } from "vitest";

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
const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("./http.server", () => ({ createCentralHttp: () => ({ get: mocks.get }) }));

import { syncCentralReservations } from "./sync.functions";

const projectId = "11111111-1111-4111-8111-111111111111";
const propertyId = "22222222-2222-4222-8222-222222222222";
const cancelledId = "44444444-4444-4444-8444-444444444444";
const reservationId = "33333333-3333-4333-8333-333333333333";
const syntheticCpf = "529.982.247-25";
let localRows: Record<string, unknown>[] = [];
let lastDelete: ReturnType<typeof vi.fn> | null = null;

async function sync(titular: Record<string, unknown>, existing = true, statementOk = true) {
  const returned = (id: string) => ({
    select: () => ({ maybeSingle: async () => ({ data: { id }, error: null }) }),
  });
  const matched = () => ({ match: vi.fn(({ id }: { id: string }) => returned(id)) });
  const deleteRow = vi.fn(matched);
  lastDelete = deleteRow;
  const writes = {
    update: vi.fn((_row: Record<string, unknown>) => matched()),
    insert: vi.fn((_row: Record<string, unknown>) => returned("r-new")),
  };
  const supabase = {
    rpc: vi.fn(async (name: string) => ({
      data:
        name === "has_admin_role"
          ? true
          : {
              active: false,
              implementation_ids: [],
              core_property_ids: [],
              reservation_ids: [],
              central_reservation_ids: [],
              task_ids: [],
            },
      error: null,
    })),
    from: (table: string) => {
      if (table === "implementation_projects") return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: projectId, core_property_id: propertyId }, error: null }) }) }) };
      if (table === "implementation_contract_conditions") return { select: () => ({ eq: () => ({ limit: () => ({ maybeSingle: async () => ({ data: { payout_mode: "platform_auto" } }) }) }) }) };
      if (table === "payout_transfers" || table === "op_tasks")
        return {
          select: () => ({
            eq: () => ({ limit: async () => ({ data: [], count: 0, error: null }) }),
          }),
        };
      return {
        ...writes,
        delete: deleteRow,
        select: () => ({
          eq: () => ({
            limit: async () => ({
              count: Number(existing) + localRows.length,
              data: [
                ...(existing
                  ? [
                      {
                        id: "r-valid",
                        implementation_id: projectId,
                        checkin_date: "2026-10-07",
                        central_reservation_id: reservationId,
                        payout_flow: "platform_auto",
                        owner_direct_cents: 0,
                      },
                    ]
                  : []),
                ...localRows,
              ],
            }),
          }),
        }),
      };
    },
  };
  mocks.get.mockImplementation(async (path: string) => path.endsWith("/statement")
    ? { ok: statementOk, data: { data: { reservation: { id: reservationId }, property: { id: propertyId }, titular_guest: { identity: { version: 1, source: "reservation", source_id: reservationId }, document_visibility: "sensitive_scope", document_status: "valid_cpf", document: syntheticCpf, ...titular }, finance: { status: "available", gross: { cents: 250000 }, cleaning: { cents: 30000 }, platform_fee: { cents: 0 } } } } }
    : path.includes("/finance/receivables/") ? { ok: false, kind: "unavailable", status: 503 }
        : path.endsWith(cancelledId)
          ? { ok: false, kind: "not_found", status: 404, confirmedMissing: true }
          : {
              ok: true,
              data: {
                meta: { api_version: "v1", request_id: "simulated" },
                data: {
                  items: [
                    {
                      id: reservationId,
                      reservation_code: null,
                      external_reservation_id: null,
                      is_block: false,
                      cancelled_at: null,
                      updated_at: "2026-10-05T12:00:00Z",
                      property_id: propertyId,
                      status: "confirmed",
                      channel: "airbnb",
                      guest_name: "Titular sintético",
                      checkin_date: "2026-10-07",
                      checkout_date: "2026-10-15",
                    },
                  ],
                  page: { limit: 100, count: 1, has_more: false, next_cursor: null },
                },
              },
            },
  );
  const handler = syncCentralReservations as unknown as (input: unknown) => Promise<unknown>;
  await handler({ context: { supabase, userId: "synthetic-admin" }, data: { implementationId: projectId, month: "2026-10" } });
  return (existing ? writes.update : writes.insert).mock.calls[0]?.[0] as Record<string, unknown> | undefined;
}

describe("Central reservation CPF import", () => {
  beforeEach(() => { localRows = []; vi.clearAllMocks(); vi.stubEnv("STAYO_API_TOKEN", "synthetic-test-token"); });

  it("updates an existing reservation with the resolved titular CPF", async () => {
    expect(await sync({ status: "resolved", name: "Titular sintético", cpf: syntheticCpf })).toMatchObject({ guest_cpf: "52998224725", gross_cents: 250000, cleaning_cents: 30000 });
  });

  it("marks missing individual payment instead of retaining a real-looking zero", async () => {
    expect(await sync({ status: "resolved" }, false)).toMatchObject({ owner_direct_cents: 0, missing_amounts: expect.arrayContaining(["owner_direct", "legacy_unreconciled"]) });
  });

  it("imports the titular CPF on new reservations without changing payout routing", async () => {
    expect(await sync({ status: "resolved", name: "Titular sintético", cpf: syntheticCpf }, false)).toMatchObject({ guest_name: "Titular sintético", guest_cpf: "52998224725", guest_document: null, payout_flow: "platform_auto" });
  });

  it.each([{}, { status: "resolved", cpf: null }, { status: "resolved", cpf: "" }, { status: "ambiguous", cpf: syntheticCpf }, { status: "missing", cpf: syntheticCpf }, { status: "resolved", cpf: "00000000000" }])("does not erase a saved CPF for unavailable or invalid titular data: %j", async (titular) => {
    expect(await sync(titular)).not.toHaveProperty("guest_cpf");
  });

  it("preserves a saved CPF when the provider statement request fails", async () => {
    expect(await sync({ status: "resolved", cpf: syntheticCpf }, true, false)).not.toHaveProperty("guest_cpf");
  });
  it("removes imported reservations no longer valid in the Guide, keeping manually adjusted ones", async () => {
    localRows = [
      { id: "r-valid", central_reservation_id: reservationId, manual_amounts: [], checkin_date: "2026-10-07" },
      {
        id: "r-cancelled",
        central_reservation_id: cancelledId,
        manual_amounts: [],
        checkin_date: "2026-10-07",
      },
      { id: "r-manual", central_reservation_id: "moved-id", manual_amounts: ["gross"], checkin_date: "2026-10-07" },
    ];
    await sync({});
    expect(lastDelete).toHaveBeenCalledTimes(1);
    const result = lastDelete?.mock.results[0];
    expect(result).toBeDefined();
    expect(result?.value.match).toHaveBeenCalledWith({
      id: "r-cancelled",
      implementation_id: projectId,
      central_reservation_id: cancelledId,
    });
  });
});

describe("monthsFrom", () => {
  it("covers the current month and the next ones across the year", async () => {
    const { monthsFrom } = await import("./sync.functions");
    expect(monthsFrom("2026-11-17", 3)).toEqual(["2026-11", "2026-12", "2027-01"]);
  });
});
