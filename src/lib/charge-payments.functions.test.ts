import { afterEach, describe, expect, it, vi } from "vitest";
import { checkChargePayment, startChargePayment } from "./charge-payments.functions";

const from = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from } }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({ inputValidator: () => ({ handler: (fn: unknown) => fn }) }),
}));
vi.mock("@tanstack/react-start/server", () => ({ setResponseHeader: vi.fn() }));
vi.mock("./api/token-hash", () => ({ hashToken: () => "hash-atual" }));
vi.mock("./pagarme-settings/vault.server", () => ({ decryptCredential: () => "simulado" }));

const chargeTable = "stayo_charges";
const paymentTable = "stayo_charge_payments";
const token = "link-de-teste-simulado";
const check = () => checkChargePayment({ data: { token } });
const start = () =>
  startChargePayment({
    data: {
      token,
      method: "card",
      payer: {
        name: "Teste",
        document: "00000000000",
        phone: "00000000000",
        email: "teste@example.com",
      },
    },
  });

type Row = Record<string, unknown>;
function fixture() {
  const charge = {
    id: "c1",
    revision: 2,
    token_hash: "hash-atual",
    state: "open",
    paid_at: null as string | null,
    paid_method: null as string | null,
    paid_amount_cents: null as number | null,
    expires_at: "2099-01-01T00:00:00Z",
    revoked_at: null as string | null,
    snapshot: {
      id: "c1",
      code: "COB-1",
      items: [{ id: "i", description: "Serviço", quantity: 2, unitCents: 500 }],
    },
  };
  const payment = {
    id: "p1",
    charge_id: "c1",
    provider_order_id: "o1",
    method: "pix",
    amount_cents: 1000,
    status: "pending",
  };
  const order = {
    id: "o1",
    status: "paid",
    amount: 1000,
    charges: [{ paid_amount: 1000 }],
    metadata: { stayo_charge_id: "c1" },
  };
  const rows: Record<string, Row[]> = {
    [chargeTable]: [charge],
    [paymentTable]: [payment],
    pagarme_settings_vault: [{ id: "sandbox", encrypted_key: "simulado" }],
  };
  const writes: string[] = [];
  const faults = { read: "", write: "", beforeCharge: () => {} };
  from.mockImplementation((table: string) => {
    let patch: Row | undefined;
    const conditions: ((row: Row) => boolean)[] = [];
    function execute(single: boolean) {
      if (patch && table === chargeTable) faults.beforeCharge();
      if ((patch ? faults.write : faults.read) === table)
        return { error: { message: "erro simulado" }, data: null };
      const matching = rows[table]!.filter((row) => conditions.every((test) => test(row)));
      if (patch && matching.length) {
        writes.push(table);
        Object.assign(matching[0]!, patch);
      }
      return { error: null, data: structuredClone(single ? (matching[0] ?? null) : matching) };
    }
    const q = {
      select: () => q,
      update: (value: Row) => {
        patch = value;
        return q;
      },
      eq: (field: string, value: unknown) => {
        conditions.push((row) => row[field] === value);
        return q;
      },
      in: (field: string, values: unknown[]) => {
        conditions.push((row) => values.includes(row[field]));
        return q;
      },
      is: (field: string, value: unknown) => q.eq(field, value),
      gt: (field: string, value: string) => {
        conditions.push((row) => String(row[field]) > value);
        return q;
      },
      order: () => q,
      limit: () => q,
      maybeSingle: () => execute(true),
      single: () => execute(true),
      then: (resolve: (result: ReturnType<typeof execute>) => void) => resolve(execute(false)),
    };
    return q;
  });
  vi.stubEnv("STAYO_CREDENTIAL_ENCRYPTION_KEY", "simulada");
  const provider = vi.fn(async (_url: string, options: RequestInit) => {
    if (options.method !== "GET") throw new Error("Criação indevida");
    return Response.json(order);
  });
  vi.stubGlobal("fetch", provider);
  return { payment, charge, order, writes, faults, provider, attempts: rows[paymentTable]! };
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("baixa de cobrança por consulta", () => {
  it.each([paymentTable, chargeTable])(
    "recupera erro de gravação em %s e não duplica a baixa",
    async (table) => {
      const { payment, charge, writes, faults, provider } = fixture();
      faults.write = table;
      await expect(check()).rejects.toThrow("confirmar");
      expect(charge.paid_at).toBeNull();
      expect(payment.status).toBe(table === paymentTable ? "pending" : "paid");
      if (table === chargeTable) await expect(start()).rejects.toThrow("confirmar");
      faults.write = "";
      await expect(check()).resolves.toEqual({ paid: true, payment: null });
      await expect(check()).resolves.toEqual({ paid: true, payment: null });
      expect(writes).toEqual([paymentTable, chargeTable]);
      expect(provider.mock.calls.map(([, req]) => req.method)).toEqual(["GET", "GET"]);
    },
  );

  it.each([paymentTable, chargeTable])(
    "erro de leitura de %s impede novo pedido",
    async (table) => {
      const { faults, provider, writes } = fixture();
      faults.read = table;
      await expect(start()).rejects.toThrow("confirmar");
      await expect(check()).rejects.toThrow("confirmar");
      expect(provider).not.toHaveBeenCalled();
      expect(writes).toEqual([]);
    },
  );

  it.each(["pedido", "cobrança", "valor do pedido", "valor pago", "snapshot", "item", "método"])(
    "rejeita divergência de %s",
    async (field) => {
      const { order, charge, payment, writes } = fixture();
      if (field === "pedido") order.id = "o2";
      if (field === "cobrança") order.metadata.stayo_charge_id = "c2";
      if (field === "valor do pedido") order.amount++;
      if (field === "valor pago") order.charges[0]!.paid_amount++;
      if (field === "snapshot") charge.snapshot.id = "c2";
      if (field === "item") charge.snapshot.items[0]!.unitCents++;
      if (field === "método") payment.method = "card";
      await expect(check()).rejects.toThrow("confirmar");
      expect(writes).toEqual([]);
    },
  );

  it.each(["revision", "token_hash", "state", "revoked_at", "expires_at"])(
    "não baixa após mudança de %s",
    async (key) => {
      const { charge, faults, writes } = fixture();
      faults.beforeCharge = () =>
        Object.assign(charge, { [key]: key === "expires_at" ? "2000-01-01" : "alterado" });
      await expect(check()).rejects.toThrow();
      expect(writes).toEqual([paymentTable]);
      expect(charge.paid_at).toBeNull();
    },
  );

  it("aceita baixa simultânea compatível sem sobrescrever a outra sessão", async () => {
    const { charge, faults, writes } = fixture();
    faults.beforeCharge = () =>
      Object.assign(charge, { paid_at: "2026-01-01", paid_method: "pix", paid_amount_cents: 1000 });
    await expect(check()).resolves.toMatchObject({ paid: true });
    expect(writes).toEqual([paymentTable]);
  });

  it("não aceita baixa concorrente por valor diferente", async () => {
    const { charge, faults } = fixture();
    faults.beforeCharge = () =>
      Object.assign(charge, { paid_at: "2026-01-01", paid_method: "pix", paid_amount_cents: 500 });
    await expect(check()).rejects.toThrow("confirmar");
  });

  it("revalida a tentativa já gravada e mantém o bloqueio quando a origem diverge", async () => {
    const { order, payment, writes } = fixture();
    payment.status = "paid";
    order.status = "canceled";
    await expect(check()).rejects.toThrow("confirmar");
    await expect(start()).rejects.toThrow("confirmar");
    expect(writes).toEqual([]);
  });

  it("confirma cartão com o acréscimo do snapshot", async () => {
    const { order, payment, charge } = fixture();
    payment.method = "card";
    payment.amount_cents = order.amount = order.charges[0]!.paid_amount = 1050;
    await expect(check()).resolves.toMatchObject({ paid: true });
    expect(charge.paid_amount_cents).toBe(1050);
  });

  it("retira tentativa cancelada sem marcar a cobrança como paga", async () => {
    const { order, payment, charge } = fixture();
    order.status = "canceled";
    await expect(check()).resolves.toEqual({ paid: false, payment: null });
    expect(payment.status).toBe("canceled");
    expect(charge.paid_at).toBeNull();
  });

  it("substitui o QR cancelado pela próxima tentativa válida", async () => {
    const { order, payment, provider, attempts } = fixture();
    attempts.push({ ...payment, id: "p2", provider_order_id: "o2", qr_code: "novo" });
    provider.mockResolvedValueOnce(Response.json({ ...order, status: "canceled" }));
    provider.mockResolvedValueOnce(Response.json({ ...order, id: "o2", status: "pending" }));
    await expect(check()).resolves.toMatchObject({ paid: false, payment: { qrCode: "novo" } });
    expect(payment.status).toBe("canceled");
  });
});
