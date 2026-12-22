import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Database } from "../../integrations/supabase/types";
import { writeFinanceContractMarker } from "../finance-contract-version";
import { statementTotals } from "./statement-contract";
import { suggestions } from "./statement-suggestions.server";

const officialRows = vi.hoisted(() => vi.fn());
vi.mock("./guide.server", () => ({ connectGuide: () => ({}), reservations: officialRows }));
beforeEach(() => {
  // Ainda é dia 22 em Gramado.
  vi.useFakeTimers({ now: new Date("2026-12-23T01:00:00Z"), toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const unit = crypto.randomUUID();
const stay = {
  implementation_id: unit,
  central_reservation_id: crypto.randomUUID(),
  channel: "airbnb",
  checkin_date: "2026-12-02",
  checkout_date: "2026-12-05",
  payout_flow: "stayo",
  gross_cents: 10000,
  cleaning_cents: 1000,
  platform_fee_cents: 500,
  owner_direct_cents: 0,
  manual_amounts: [],
  missing_amounts: [],
  notes: writeFinanceContractMarker("texto privado", true),
};
const direct = {
  ...stay,
  central_reservation_id: crypto.randomUUID(),
  checkin_date: "2026-12-06",
  checkout_date: "2026-12-08",
  payout_flow: "platform_auto",
  owner_direct_cents: 6800,
};
type Row = Record<string, unknown>;
function fixture(stays: Row[], incomplete = "") {
  const tables = {
    implementation_contract_conditions: [{ implementation_id: unit, administration_fee: 20 }],
    payout_reservations: stays,
    property_expenses: [] as Row[],
    payout_transfers: [] as Row[],
    payout_payment_requests: [] as Row[],
  };
  officialRows.mockResolvedValue(
    stays
      .filter((r) => r["implementation_id"] === unit)
      .map((r) => ({
        id: r["central_reservation_id"],
        property_id: unit,
        checkin_date: r["checkin_date"],
        checkout_date: r["checkout_date"],
        status: "confirmed",
        is_block: false,
        cancelled_at: null,
        channel: "airbnb",
        source_channel: "airbnb",
      })),
  );
  const calls: URL[] = [];
  const db = createClient<Database>("https://private.invalid", "synthetic", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (url, init) => {
        const u = new URL(String(url));
        calls.push(u);
        const key = u.pathname.split("/").at(-1)!;
        const source: Row[] = tables[key as keyof typeof tables];
        if ((init?.method !== "GET" && init?.method !== "HEAD") || !source)
          throw Error("Acesso inesperado");
        const rows = source.filter((r) =>
          [...u.searchParams].every(([name, condition]) => {
            if (name === "select" || name === "order") return true;
            const value = String(r[name]);
            if (condition.startsWith("eq.")) return value === condition.slice(3);
            if (condition.startsWith("gte.")) return value >= condition.slice(4);
            if (condition.startsWith("lte.")) return value <= condition.slice(4);
            if (condition.startsWith("gt.")) return Number(value) > Number(condition.slice(3));
            if (condition.startsWith("in.("))
              return condition.slice(4, -1).split(",").includes(value);
            if (condition === "not.is.null") return r[name] != null;
            throw Error("Filtro inesperado");
          }),
        );
        const headers = { "content-range": "0-0/" + (rows.length + Number(incomplete === key)) };
        return init.method === "HEAD"
          ? new Response(null, { headers })
          : Response.json(rows, { headers });
      },
    },
  });
  return {
    tables,
    calls,
    read: (start = "2026-01-01", end: string | null = null, month = "2026-12") =>
      suggestions(db, unit, month, start, end, unit),
  };
}

it("separa o split confirmado, a parte Stayo e a previsão sem duplicar taxa ou despesa", async () => {
  const { read, tables, calls } = fixture([
    stay,
    direct,
    {
      ...stay,
      central_reservation_id: crypto.randomUUID(),
      checkin_date: "2026-12-21",
      checkout_date: "2026-12-23",
      notes: writeFinanceContractMarker("[fee-netted] [admin-pct:10]", true),
    },
    { ...stay, implementation_id: crypto.randomUUID() },
    {
      ...stay,
      central_reservation_id: crypto.randomUUID(),
      checkin_date: "2026-12-12",
      checkout_date: "2026-12-14",
      notes: "[statement-excluded]",
    },
  ]);
  const cost = {
    implementation_id: unit,
    charged_to_owner: true,
    occurred_on: "2026-12-11",
    amount_cents: 300,
  };
  tables.property_expenses.push(cost, { ...cost, charged_to_owner: false });
  const result = await read();
  expect(result.warnings).toEqual([]);
  expect(statementTotals(result.items)).toMatchObject({
    paid: 6800,
    balance: 6500,
    forecast: 8100,
  });
  expect(result.items.map((i) => [i.kind, i.amount])).toEqual([
    ["earning", 6800],
    ["earning", 6800],
    ["airbnb", 6800],
    ["deduction", 300],
    ["forecast", 8100],
  ]);
  const again = await read();
  const ids = [...result.items, ...again.items].map((item) => item.id);
  expect(new Set(ids).size).toEqual(ids.length);
  expect(JSON.stringify(result)).not.toContain("texto privado");
  for (const id of [unit, stay.central_reservation_id, direct.central_reservation_id])
    expect(JSON.stringify(result)).not.toContain(id);
  for (const u of calls) {
    expect(u.searchParams.get("implementation_id")).toBe("eq." + unit);
    expect(u.searchParams.get("select")).not.toMatch(
      /\*|guest|cpf|description|receipt_path|snapshot/,
    );
  }
});

it("divergência da divisão não vira saldo da Stayo", async () => {
  const { items, warnings } = await fixture([{ ...direct, owner_direct_cents: 6380 }]).read();
  expect(items.map((i) => [i.kind, i.amount])).toEqual([
    ["earning", 6380],
    ["airbnb", 6380],
  ]);
  expect(warnings.join()).toMatch(/difere/);
});

it.each([
  [{ missing_amounts: ["payout_pending"] }, /sem confirmação/],
  [{ missing_amounts: ["identity_pending"] }, /identificação/],
  [{ missing_amounts: ["payout_flow_pending"] }, /conciliação/],
  [{ missing_amounts: ["receivable_unavailable"] }, /recebível/],
  [{ owner_direct_cents: 0 }, /sem confirmação/],
  [{ checkin_date: "2026-12-23", checkout_date: "2026-12-29" }, /sem confirmação/],
  [{ manual_amounts: ["owner_direct"] }, /sem confirmação/],
  [{ notes: "texto privado" }, /anterior/],
  [{ payout_flow: "stayo" }, /quem recebeu/],
  [{ checkin_date: "2026-12-04" }, /conciliação/],
] as const)("evita sugerir um saldo parcial ou sem prova (%j)", async (patch, message) => {
  const { items, warnings } = await fixture([stay, { ...direct, ...patch }]).read();
  expect(items).toEqual([]);
  expect(warnings.join()).toMatch(message);
});

it("não adota taxa padrão quando o contrato não informa o percentual", async () => {
  const { read, tables } = fixture([stay]);
  tables.implementation_contract_conditions.length = 0;
  const result = await read();
  expect(result.items).toEqual([]);
  expect(result.warnings.join()).toMatch(/taxa de administração/);
});

it("exige a estadia completa e a despesa dentro da autorização", async () => {
  const { read, tables } = fixture([
    stay,
    direct,
    {
      ...stay,
      central_reservation_id: crypto.randomUUID(),
      checkin_date: "2026-12-22",
      checkout_date: "2026-12-30",
    },
  ]);
  tables.property_expenses.push({
    implementation_id: unit,
    charged_to_owner: true,
    occurred_on: "2026-12-04",
    amount_cents: 300,
  });
  const result = await read("2026-12-05", "2026-12-26");
  expect(result.items.map((i) => i.kind)).toEqual(["earning", "airbnb"]);
  expect(result.warnings.join()).toMatch(/parcial/);
  await expect(read("2026-12-05", null, "2026-11")).rejects.toThrow(/fora/);
});

it("a baixa exige o comprovante da mesma competência, ficha, transferência e valor", async () => {
  const { read, tables } = fixture([{ ...stay, checkin_date: "2026-11-30" }]);
  const query = () => read("2026-01-01", null, "2026-11");
  const id = crypto.randomUUID();
  const fields = { implementation_id: unit, competence: "2026-11", amount_cents: 6100 };
  const request = { ...fields, transfer_id: id, receipt_path: "privado", receipt_size: 100 };
  tables.payout_payment_requests.push({ ...request, transfer_id: null });
  expect((await query()).items.map((i) => i.kind)).toEqual(["earning"]);
  tables.payout_transfers.push({ ...fields, id, paid_on: "2026-12-04" });
  for (const patch of [
    { receipt_path: null },
    { amount_cents: 1 },
    { competence: "2026-12" },
    { implementation_id: crypto.randomUUID() },
  ]) {
    tables.payout_payment_requests[0] = { ...request, ...patch };
    expect((await query()).items).toEqual([]);
  }
  tables.payout_payment_requests.push(request);
  const result = await query();
  expect(result.items[1]).toMatchObject({ kind: "transfer", date: "2026-12-04", amount: 6100 });
  expect(JSON.stringify(result)).not.toContain(id);
  expect((await read("2026-11-15", null, "2026-11")).items).toEqual([]);
  expect(await read("2026-01-01", "2026-12-03", "2026-11")).toMatchObject({
    items: [],
    suppressGuide: true,
  });
  tables.payout_transfers[0]!["paid_on"] = "2026-12-23";
  expect((await query()).items).toEqual([]);
});

it("leitura truncada não produz balancete vazio", async () => {
  await expect(fixture([stay], "property_expenses").read()).rejects.toThrow(/incompleta/);
});

it("não sugere parcela incompleta quando o demonstrativo excede os limites de revisão", async () => {
  const { read, tables } = fixture([stay]);
  tables.property_expenses.push(
    ...Array.from({ length: 80 }, () => ({
      implementation_id: unit,
      charged_to_owner: true,
      occurred_on: "2026-12-03",
      amount_cents: 100,
    })),
  );
  const actual = await read();
  expect(actual.items).toEqual([]);
  expect(actual.warnings.join()).toMatch(/quantidade/);
});

it.each([
  { status: "cancelled" },
  { review: true },
  { is_block: true },
  { id: crypto.randomUUID() },
])("retém a sugestão local quando a estadia do Guia diverge %j", async (patch) => {
  const { read } = fixture([stay]);
  officialRows.mockResolvedValueOnce([
    {
      id: stay.central_reservation_id,
      property_id: unit,
      checkin_date: stay.checkin_date,
      checkout_date: stay.checkout_date,
      status: "confirmed",
      is_block: false,
      cancelled_at: null,
      channel: "airbnb",
      source_channel: "airbnb",
      ...patch,
    },
  ]);
  expect(await read()).toMatchObject({ items: [], suppressGuide: true });
});
