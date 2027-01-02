import { buildIncident } from "./payout-incidents";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { writeFinanceContractMarker } from "./finance-contract-version";
import { saveSchema, type ClosingInput } from "./payout-month-document";
import {
  matchingProposalUnits,
  readMonthDocument,
  readClosedDocument,
  readClosedPdf,
  saveMonthDocument,
} from "./payout-month-document.server";

const archive = vi.hoisted(() => ({ readRevision: vi.fn(), appendRevision: vi.fn() }));
const guide = vi.hoisted(() => ({ gate: vi.fn(), checkPayoutLink: vi.fn(), listAll: vi.fn() }));
vi.mock("./payout-archive.server", () => archive);
vi.mock("./stayo-central/sync.server", () => guide);

const implementationId = "11111111-1111-4111-8111-111111111111";
const core = "22222222-2222-4222-8222-222222222222";
const actor = "33333333-3333-4333-8333-333333333333";
const origin = "44444444-4444-4444-8444-444444444444";
const owner = "55555555-5555-4555-8555-555555555555";
const key = { implementationId, month: "2026-12" };
const stay = {
  reservation_code: "RSV-10001",
  channel: "airbnb",
  checkin_date: "2026-12-26",
  checkout_date: "2027-01-03",
};
const booking = { ...stay, id: origin, property_id: core, status: "confirmed", is_block: false };

type Read = Awaited<ReturnType<typeof readMonthDocument>>;
type Client = Parameters<typeof readMonthDocument>[0];
function fixture() {
  const project = {
    id: implementationId,
    nickname: "Imóvel teste",
    owner_id: owner,
    core_property_id: core,
    status: "ativo",
  };
  const row = {
    ...stay,
    id: "66666666-6666-4666-8666-666666666666",
    implementation_id: implementationId,
    central_reservation_id: origin,
    updated_at: "2026-12-20T02:00:00Z",
    closing_source: null,
    closing_revision: null,
    closing_kind: null,
    missing_amounts: ["classify:cleaning"],
    gross_cents: 50000,
    cleaning_cents: 0,
    platform_fee_cents: 9106,
    owner_direct_cents: 0,
    payout_flow: "stayo",
    notes: writeFinanceContractMarker("observação sigilosa", true),
    guest_name: "Hóspede fictício",
    guest_cpf: "documento privado",
  };
  const pix: { id: string }[] = [];
  const transfers: { id: string; competence: string; amount_cents: number }[] = [];
  const relations: Record<string, unknown[]> = {
    implementation_projects: [project],
    implementation_contract_conditions: [],
    payout_statement_rows: [row],
    property_expenses: [],
    payout_transfers: transfers,
    payout_payment_requests: pix,
  };
  // Somente leituras. Uma tentativa de alterar reserva, pagamento ou cadastro falha no teste.
  const from = vi.fn((table: string) => {
    const data = relations[table];
    if (!data) throw Error("Tabela inesperada");
    const one = async () => ({ error: null, data: data[0] ?? null });
    return Object.assign(Promise.resolve({ data, error: null, count: data.length }), {
      select() {
        return this;
      },
      eq() {
        return this;
      },
      gte() {
        return this;
      },
      lte() {
        return this;
      },
      gt() {
        return this;
      },
      is() {
        return this;
      },
      order() {
        return this;
      },
      limit() {
        return this;
      },
      single: one,
      maybeSingle: one,
    });
  });
  const db = { from } as unknown as Client;
  const read = () => readMonthDocument(db, key);
  const save = (doc: Read, action: ClosingInput["action"]) =>
    saveMonthDocument(
      db,
      actor,
      saveSchema.parse({
        ...key,
        revision: doc.revision,
        basis: doc.basis,
        action,
        form: doc.form,
      }),
    );
  const completed = async () => {
    const doc = await read();
    doc.form.fee = 20;
    doc.form.reason = "Conferência no extrato";
    Object.assign(doc.form.rows[0]!, {
      extra: 450000,
      cleaning: 25000,
      received: 372715,
      checked: true,
    });
    return doc;
  };
  return { db, row, project, from, pix, transfers, read, save, completed };
}

describe("fechamento documental mensal sem movimentação financeira", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    const entries: unknown[] = [];
    archive.readRevision.mockImplementation(
      async (_: Client, id: string, month: string, version?: number) => {
        expect([id, month]).toEqual([implementationId, key.month]);
        const revision = version ?? entries.length;
        return entries[revision - 1]
          ? { revision, payload: structuredClone(entries[revision - 1]) }
          : null;
      },
    );
    archive.appendRevision.mockImplementation(
      async (_: Client, id: string, month: string, expected: number, payload: unknown) => {
        expect([id, month, expected]).toEqual([implementationId, key.month, entries.length]);
        return entries.push(structuredClone(payload));
      },
    );
    guide.gate.mockResolvedValue({});
    guide.checkPayoutLink.mockResolvedValue(undefined);
    guide.listAll.mockResolvedValue([booking]);
  });

  it("não aceita a omissão, troca de imóvel ou fechamento de ocorrência pendente", async () => {
    const { completed, read, save, row } = fixture();
    const doc = await completed();
    const entry = buildIncident(
      {
        implementationId,
        code: stay.reservation_code,
        arrival: stay.checkin_date,
        departure: stay.checkout_date,
        date: stay.checkin_date,
        kind: "request",
        net: 40894,
        services: 0,
        pct: 20,
        requested: null,
        scheduled: null,
        posted: null,
        batch: null,
        breakfasts: 0,
        lunches: 0,
        lights: 0,
        estimate: 0,
        suspended: 0,
        destinationId: null,
        movedOn: null,
      },
      row.id,
    );
    doc.form.incidents = [{ ...entry, implementationId: owner }];
    await expect(save(doc, "save")).rejects.toThrow(/mudaram/);
    doc.form.incidents = [entry];
    expect(await save(doc, "save")).toBe(1);
    const draft = await read();
    expect(draft.form.incidents).toEqual([entry]);
    await expect(save(draft, "close")).rejects.toThrow(/pendentes/);
    delete draft.form.incidents;
    await expect(save(draft, "save")).rejects.toThrow(/mudaram/);
    expect(archive.appendRevision).toHaveBeenCalledTimes(1);
  });

  it("salva ajustes, fecha com saldo zero e preserva o relatório ao reabrir e fechar de novo", async () => {
    const { db, read, save, completed } = fixture();
    const blank = await read();
    expect(blank).toMatchObject({
      report: null,
      revision: 0,
      versions: [],
      form: { fee: null, rows: [{ cleaning: null, received: null }] },
    });
    expect(archive.appendRevision).not.toHaveBeenCalled();
    await expect(save(blank, "close")).rejects.toThrow(/pendentes/);
    const filled = await completed();
    expect(await save(filled, "save")).toBe(1);
    expect(guide.listAll).not.toHaveBeenCalled();
    const draft = await read();
    expect(draft).toMatchObject({ report: null, revision: 1, changed: false, form: filled.form });
    await expect(readClosedDocument(db, key, 1)).rejects.toThrow();
    await expect(save(filled, "close")).rejects.toThrow(/mudaram/);
    expect(await save(draft, "close")).toBe(2);
    expect(guide.listAll).toHaveBeenCalledWith(expect.anything(), "reservations", {
      property_id: core,
      checkin_from: "2026-12-01",
      checkin_to: "2026-12-31",
    });
    const closed = await read();
    expect(closed).toMatchObject({
      revision: 2,
      versions: [2],
      report: {
        version: 2,
        balance: 0,
        lines: [{ net: 465894, fee: 93179, share: 372715, received: 372715 }],
      },
    });
    await expect(save(closed, "save")).rejects.toThrow();
    await expect(save(closed, "close")).rejects.toThrow();
    expect(await save(closed, "reopen")).toBe(3);
    const reopened = await read();
    expect(reopened).toMatchObject({ report: null, revision: 3, versions: [2], form: filled.form });
    reopened.form.rows[0]!.received = 100000;
    expect(await save(reopened, "close")).toBe(4);
    expect(await read()).toMatchObject({
      versions: [2, 4],
      report: { version: 4, balance: 272715 },
    });
    expect(await readClosedDocument(db, key, 2)).toEqual(closed.report);
    expect(JSON.stringify(archive.appendRevision.mock.calls.map((call) => call[4]))).not.toMatch(
      /observação sigilosa|documento privado|Hóspede fictício/,
    );
    expect(archive.appendRevision).toHaveBeenCalledTimes(4);
  });

  it("separa a baixa posterior da versão imutável e não a transporta para outra base", async () => {
    const { db, row, project, save, completed, transfers } = fixture();
    const initial = await completed();
    initial.form.rows[0]!.received = 0;
    await save(initial, "close");
    const original = await readClosedDocument(db, key, 1);
    transfers.push({ id: origin, competence: key.month, amount_cents: original.balance });
    const live = await readClosedPdf(db, key, 1, false);
    expect(live.report).toEqual(original);
    expect(live.historical).toBe(false);
    expect(live.ledger.transfers[0]?.amount_cents).toBe(original.balance);
    expect((await readClosedPdf(db, key, 1, true)).ledger.transfers).toEqual([]);
    await expect(readClosedPdf(db, key, 2, false)).rejects.toThrow(/Versão/);
    row.gross_cents++;
    expect(await readClosedPdf(db, key, 1, false)).toMatchObject({
      historical: true,
      ledger: { transfers: [] },
    });
    project.owner_id = actor;
    await expect(readClosedPdf(db, key, 1, false)).rejects.toThrow(/vínculo/);
    expect(archive.appendRevision).toHaveBeenCalledTimes(1);
  });

  it("após atualização exibe a versão salva e pede nova conferência da linha alterada", async () => {
    const { db, read, save, completed, row, project } = fixture();
    await save(await completed(), "close");
    const previous = await readClosedDocument(db, key, 1);
    row.gross_cents += 100;
    project.nickname = "Novo apelido";
    const frozen = await read();
    expect(frozen).toMatchObject({
      changed: true,
      report: previous,
      source: { property: "Imóvel teste", rows: [{ gross: 50000 }] },
    });
    await save(frozen, "reopen");
    expect(await read()).toMatchObject({
      report: null,
      form: { rows: [{ gross: 50100, checked: false, received: null }] },
    });
    expect(await readClosedDocument(db, key, 1)).toEqual(previous);
  });

  it.each(["owner_id", "core_property_id"] as const)(
    "bloqueia acesso ao trocar %s",
    async (field) => {
      const { db, read, save, completed, project } = fixture();
      await save(await completed(), "close");
      project[field] = actor;
      await expect(read()).rejects.toThrow(/vínculo/);
      await expect(readClosedDocument(db, key, 1)).rejects.toThrow(/vínculo/);
    },
  );

  it("confere acesso antes de consultar registros ou carregar versões", async () => {
    const { db, from, read, save, completed } = fixture();
    const doc = await completed();
    from.mockClear();
    archive.readRevision.mockClear();
    guide.gate.mockRejectedValue(Error("Sem permissão"));
    await expect(read()).rejects.toThrow(/permissão/);
    await expect(readClosedDocument(db, key, 1)).rejects.toThrow(/permissão/);
    await expect(save(doc, "save")).rejects.toThrow(/permissão/);
    expect(from).not.toHaveBeenCalled();
    expect(archive.readRevision).not.toHaveBeenCalled();
    expect(archive.appendRevision).not.toHaveBeenCalled();
  });

  it.each(["Pix", "baixa"])("protege o mês com %s mesmo após recarregar", async (mode) => {
    const { read, save, completed, pix, transfers } = fixture();
    const doc = await completed();
    if (mode === "Pix") pix.push({ id: origin });
    else transfers.push({ id: origin, competence: key.month, amount_cents: 100 });
    await expect(save(doc, "close")).rejects.toThrow();
    expect((await read()).protected).toBe(true);
    await expect(save(await completed(), "save")).rejects.toThrow();
    await expect(save(await completed(), "close")).rejects.toThrow();
    expect(archive.appendRevision).not.toHaveBeenCalled();
  });

  it("trava a revisão se os valores mudarem antes ou durante a conferência com o Guia", async () => {
    const { row, save, completed } = fixture();
    const old = await completed();
    row.gross_cents += 100;
    await expect(save(old, "close")).rejects.toThrow(/mudaram/);
    guide.listAll.mockImplementationOnce(async () => {
      row.platform_fee_cents++;
      return [booking];
    });
    await expect(save(await completed(), "close")).rejects.toThrow(/mudaram/);
    expect(archive.appendRevision).not.toHaveBeenCalled();
  });

  it.each([
    { reason: "ausente no Guia", bookings: [] },
    { reason: "em outro imóvel", bookings: [{ ...booking, property_id: owner }] },
    { reason: "pendente", bookings: [{ ...booking, status: "pending" }] },
    { reason: "ausente no ADM", bookings: [booking, { ...booking, id: actor }] },
  ])("bloqueia o fechamento com uma reserva $reason", async ({ bookings }) => {
    const { save, completed } = fixture();
    guide.listAll.mockResolvedValueOnce(bookings);
    await expect(save(await completed(), "close")).rejects.toThrow();
    expect(archive.appendRevision).not.toHaveBeenCalled();
  });
});

it("só sugere taxa com titular e identificação completa da unidade, sem presumir vínculo", () => {
  const unit = {
    id: implementationId,
    code: "A",
    owner_id: owner,
    core_property_id: core,
    condominium_name: "Condomínio teste",
    tower: "Torre B",
    unit: "406",
    nickname: "Teste B406",
  };
  const proposal = {
    ...unit,
    id: origin,
    code: "B",
    core_property_id: null,
    condominium_name: "Residencial Condominio Teste",
    tower: "B",
  };
  expect(
    matchingProposalUnits(unit, [
      proposal,
      { ...proposal, unit: "407" },
      { ...proposal, tower: "A" },
      { ...proposal, owner_id: actor },
      { ...proposal, core_property_id: actor },
      { ...proposal, nickname: null },
    ]),
  ).toEqual([proposal]);
  expect(matchingProposalUnits({ ...unit, owner_id: null }, [proposal])).toEqual([]);
});
