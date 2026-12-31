import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CENTRAL_BASE_URL } from "../stayo-central/contracts";
import { meta, pid, reservationFixture, rid } from "../stayo-central/fixtures.test-support";
import { statementTotals } from "./statement-contract";
import { guideEstimates } from "./statement-guide.server";

const wire = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-22T16:00:00Z"), toFake: ["Date"] });
  vi.stubEnv("STAYO_API_TOKEN", "synthetic");
  vi.stubEnv("STAYO_API_URL", CENTRAL_BASE_URL);
  vi.stubGlobal("fetch", wire);
});
afterEach(() => {
  wire.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const entry = {
  ...reservationFixture(),
  channel: "AirBNB",
  source_channel: "Airbnb",
  checkin_date: "2026-12-05",
  checkout_date: "2026-12-08",
};
const money = (cents: number | null) => ({
  currency: "BRL",
  cents,
  origin: "estimated",
  reliability: "pending_reconciliation",
});
const direct = {
  payout_status: "pending_confirmation",
  configured: true,
  proven: false,
  stayo_liability_recognized: false,
  owner_share_calculated: money(7381),
  owner_received_direct: money(null),
};
const detail = {
  id: rid,
  reservation_id: rid,
  receivable_id: crypto.randomUUID(),
  property: { id: pid, name: "privado" },
  holder: { name: "privado" },
  stay: { checkin_date: entry.checkin_date, checkout_date: entry.checkout_date },
  reservation_status: "confirmed",
  financial_status: "waiting",
  channel: "Airbnb",
  currency: "BRL",
  stay_nature: null,
  financial_completeness: "complete",
  missing_fields: [],
  field_status: { gross: "known", cleaning: "known", channel_commission: "known" },
  values: {
    gross: money(14250),
    cleaning: money(2250),
    channel_commission: money(2225),
    owner_economic_value: money(7381),
  },
  direct_payout: direct,
  differences: [],
  alerts: ["PAYOUT_MODE_UNCONFIRMED"],
};
const read = (start = "2026-09-05", end: string | null = null) =>
  guideEstimates(pid, "2026-12", start, end);
function mock(items: unknown[] = [entry], response: unknown = detail) {
  wire.mockImplementation(async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (init?.method !== "GET") throw Error("Apenas leitura");
    if (path === "/api/v1/admin/reservations")
      return Response.json({
        meta,
        data: {
          items,
          page: { count: items.length, limit: 100, has_more: false, next_cursor: null },
        },
      });
    if (path === "/api/v1/finance/receivables/" + rid && response)
      return Response.json({ meta, data: response });
    return new Response("privado", { status: 404 });
  });
}

it("usa só o líquido explícito em centavos, sem presumir taxa, recebimento ou dívida", async () => {
  mock();
  const result = await read();
  expect(result.items).toEqual([
    {
      id: expect.any(String),
      date: entry.checkin_date,
      amount: 7381,
      kind: "forecast",
      label: expect.any(String),
    },
  ]);
  expect(statementTotals(result.items)).toMatchObject({ paid: 0, balance: 0, forecast: 7381 });
  expect(result.warnings.join()).toMatch(/Despesas e repasses/);
  for (const secret of [rid, pid, "privado", entry.guest_name])
    expect(JSON.stringify(result)).not.toContain(secret);
  expect(
    wire.mock.calls.map(([url, opts]) => [new URL(String(url)).pathname, opts?.method]),
  ).toEqual([
    ["/api/v1/admin/reservations", "GET"],
    ["/api/v1/finance/receivables/" + rid, "GET"],
  ]);
  expect(new URL(String(wire.mock.calls[1]![0])).searchParams.get("projection")).toBe("minimal");
  expect((await read()).items[0]?.id).not.toBe(result.items[0]?.id);
});

it("sugere apenas previsão mesmo depois da saída se a modalidade não for direta", async () => {
  mock([entry], {
    ...detail,
    direct_payout: { ...direct, payout_status: "not_applicable", configured: false },
  });
  expect((await read()).items.map((i) => i.kind)).toEqual(["forecast"]);
});

it("pagamento confirmado e comprovado entra uma única vez, sem gerar saldo", async () => {
  const paid = {
    ...direct,
    payout_status: "confirmed",
    proven: true,
    owner_received_direct: { ...money(7380), origin: "real", reliability: "confirmed" },
  };
  mock([entry], { ...detail, direct_payout: paid });
  const { items, warnings } = await read();
  expect(items.map((i) => [i.kind, i.amount])).toEqual([
    ["earning", 7380],
    ["airbnb", 7380],
  ]);
  expect(statementTotals(items)).toMatchObject({ balance: 0, paid: 7380, forecast: 0 });
  expect(warnings.join()).toMatch(/check-in/);
  expect(warnings.join()).toMatch(/difere/);
  mock([entry], { ...detail, direct_payout: { ...paid, owner_received_direct: money(7380) } });
  expect((await read()).items.map((i) => i.kind)).toEqual(["forecast"]);
});

it.each([
  { reservation_id: crypto.randomUUID() },
  { property: { id: crypto.randomUUID() } },
  { property_id: crypto.randomUUID() },
  { stay: { ...detail.stay, checkout_date: "2026-12-09" } },
  { financial_completeness: "incomplete" },
  { missing_fields: ["gross"] },
  { financial_status: "cancelled" },
  { stay_nature: "courtesy" },
  { currency: "USD" },
  { differences: [{}] },
  { direct_payout: { ...direct, owner_share_calculated: money(5555) } },
  { direct_payout: { ...direct, owner_share_calculated: money(7381.1) } },
  { direct_payout: { ...direct, owner_received_direct: money(5000) } },
  { values: { ...detail.values, owner_economic_value: money(null) } },
])("retém valores divergentes ou incompletos (%j)", async (patch) => {
  mock([entry], { ...detail, ...patch });
  const result = await read();
  expect(result.items).toEqual([]);
  expect(result.warnings.join()).toMatch(/incompleta/);
});

it("descarta conflitos, canceladas, bloqueios, outras competências e períodos fora da autorização antes de consultar valores", async () => {
  const row = (patch: object) => ({ ...entry, id: crypto.randomUUID(), ...patch });
  mock([
    entry,
    row({ checkin_date: "2026-12-07" }),
    row({ status: "cancelled" }),
    row({ is_block: true }),
    row({ checkin_date: "2026-11-30", checkout_date: "2026-12-01" }),
    row({ checkin_date: "2026-12-02", checkout_date: "2026-12-03" }),
    row({ checkin_date: "2026-12-21", checkout_date: "2026-12-25" }),
  ]);
  expect((await read("2026-12-03", "2026-12-22")).items).toEqual([]);
  expect(wire).toHaveBeenCalledTimes(1);
});

it("um 404 financeiro omite a previsão e informa a lacuna", async () => {
  mock([entry], null);
  const result = await read();
  expect(result.items).toEqual([]);
  expect(result.warnings.join()).toMatch(/incompleta/);
});

it("recusa divergência no catálogo e nega vigência inválida antes de consultar", async () => {
  await expect(read("2027-01-01")).rejects.toThrow();
  expect(wire).not.toHaveBeenCalled();
  mock([{ ...entry, property_id: crypto.randomUUID() }]);
  const result = await read();
  expect(result.items).toEqual([]);
  expect(result.warnings.join()).toMatch(/indisponível/);
  expect(wire).toHaveBeenCalledTimes(1);
});

it("zero sem observação do canal mantém somente previsão, mesmo diante de indicação de split", async () => {
  const noObservation = { ...money(0), origin: "indeterminate" };
  const differences = [
    {
      field: "gross",
      basis: "stored_vs_channel_observation",
      official_cents: 14250,
      compared_cents: 0,
      delta_cents: -14250,
    },
    {
      field: "channel_commission",
      basis: "stored_vs_channel_observation",
      official_cents: 2225,
      compared_cents: 0,
      delta_cents: -2225,
    },
  ];
  const data = {
    ...detail,
    differences,
    values: { ...detail.values, real_gross: noObservation, real_channel_fee: noObservation },
    direct_payout: {
      ...direct,
      payout_status: "confirmed",
      proven: true,
      owner_received_direct: { ...money(7381), origin: "real", reliability: "confirmed" },
    },
  };
  mock([entry], data);
  const result = await read();
  expect(result.warnings.join()).toContain("sem confirmação");
  expect(statementTotals(result.items)).toMatchObject({ forecast: 7381, paid: 0, balance: 0 });
  for (const patch of [
    { values: { ...data.values, real_gross: { ...noObservation, origin: "real" } } },
    { values: detail.values },
    { financial_status: "received" },
    { differences: [differences[0], differences[0]] },
    ...[
      { basis: "stored_vs_active_manual_metadata" },
      { official_cents: 14249, delta_cents: -14249 },
      { compared_cents: 1 },
      { delta_cents: -1 },
    ].map((change) => ({ differences: [{ ...differences[0], ...change }] })),
  ]) {
    mock([entry], { ...data, ...patch });
    expect((await read()).items).toEqual([]);
  }
});
