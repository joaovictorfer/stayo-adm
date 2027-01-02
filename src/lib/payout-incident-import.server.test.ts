import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildIncident, type IncidentInput } from "./payout-incidents";
import { initialForm, type ClosingInput, type MonthSource } from "./payout-month-document";
import type { IncidentImportResult } from "./payout-incident-import.server";
import { getIncidentPreview, importIncidentDrafts } from "./payout-incident-import.functions";

const { read, save, gate, listAll } = vi.hoisted(() => ({
  read: vi.fn(),
  save: vi.fn(),
  gate: vi.fn(),
  listAll: vi.fn(),
}));
vi.mock("./stayo-central/sync.server", () => ({ gate, listAll }));
vi.mock("./payout-month-document.server", () => ({
  readMonthDocument: read,
  saveMonthDocument: save,
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: "auth" }));
vi.mock("@tanstack/react-start/server", () => ({ setResponseHeader: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    middleware: (auth: string[]) => ({
      validator: (validate: (input: unknown) => unknown) => ({
        handler:
          (handle: (input: unknown) => unknown) => async (context: unknown, data: unknown) => {
            expect(auth).toEqual(["auth"]);
            return handle({ context, data: validate(data) });
          },
      }),
    }),
  }),
}));

type Handler = (context: unknown, data: unknown) => Promise<IncidentImportResult[]>;
const preview = getIncidentPreview as unknown as Handler;
const submit = importIncidentDrafts as unknown as Handler;
const uuid = (n: number) => "deadbeef-1111-4111-8111-" + String(n).padStart(12, "0");
const actor = uuid(1);
const id = uuid(2);
const dest = uuid(3);
const project = (id: string, unit: string, core: string) => ({
  id,
  unit,
  code: "IMP-" + unit,
  nickname: "Teste " + unit,
  core_property_id: core,
  status: "prospect",
  condominium_name: "Teste",
});
const projects = [project(id, "101", uuid(4)), project(dest, "102", uuid(5))];
const first: IncidentInput = {
  implementationId: id,
  code: "RSV-00001",
  arrival: "2026-12-27",
  departure: "2026-12-31",
  date: "2026-12-31",
  kind: "request",
  net: 20000,
  services: 1000,
  pct: 20,
  requested: 8000,
  posted: null,
  scheduled: null,
  batch: null,
  breakfasts: 2,
  lunches: 0,
  lights: 1,
  estimate: 5000,
  suspended: 0,
  destinationId: null,
  movedOn: null,
};
const next: IncidentInput = {
  ...first,
  code: "RSV-00002",
  arrival: "2026-12-31",
  departure: "2027-01-01",
  kind: "move",
  destinationId: dest,
  movedOn: "2026-12-31",
};
const january: IncidentInput = {
  ...first,
  code: "RSV-00003",
  arrival: "2027-01-01",
  departure: "2027-01-04",
  date: "2027-01-01",
};
const batch = { version: 1, rows: [first, next, january] };

function month(rows: IncidentInput[]) {
  const source: MonthSource = {
    implementationId: id,
    month: rows[0]!.arrival.slice(0, 7),
    property: "Teste 101",
    owner: null,
    core: uuid(4),
    status: "prospect",
    fee: 20,
    mode: null,
    expenses: [],
    transfers: [],
    pixOpen: false,
    rows: rows.map((r, i) => ({
      code: r.code,
      arrival: r.arrival,
      departure: r.departure,
      origin: uuid(i + 20),
      id: uuid(i + 10),
      parent: null,
      item: false,
      revision: "1",
      channel: "airbnb",
      pct: null,
      gross: 22000,
      cleaning: 1000,
      platform: 2000,
      netted: false,
      direct: null,
      fixed: false,
      excluded: false,
      issues: [],
      pendingIdentity: true,
      locked: false,
    })),
  };
  const form = initialForm(source);
  form.reason = "Justificativa restrita";
  form.rows[0]!.extra = 300;
  return {
    source,
    form,
    revision: 4,
    basis: "a".repeat(64),
    protected: false,
    changed: false,
    report: null,
  };
}
function fixture() {
  const dec = month([first, next]);
  const jan = month([january]);
  const context = {
    userId: actor,
    supabase: {
      from: vi.fn((table: string) => {
        expect(table).toBe("implementation_projects");
        return {
          select() {
            return this;
          },
          not() {
            return this;
          },
          order() {
            return this;
          },
          range: async () => ({ data: projects, error: null, count: projects.length }),
        };
      }),
    },
  };
  gate.mockResolvedValue("guia");
  listAll.mockResolvedValue(
    projects.map((p) => ({ id: p.core_property_id, name: p.nickname, status: "active" })),
  );
  const find = (month: string) => (month === dec.source.month ? dec : jan);
  read.mockImplementation(async (_db, { month }) => structuredClone(find(month)));
  save.mockImplementation(async (_db, _actor, input: ClosingInput) => {
    const doc = find(input.month);
    doc.form = structuredClone(input.form);
    return ++doc.revision;
  });
  return { context, dec, jan };
}
const expected = (groups: IncidentImportResult[]) =>
  groups
    .filter((g) => g.status === "ready")
    .map(({ implementationId, month, basis, revision }) => ({
      implementationId,
      month,
      basis,
      revision,
    }));

describe("importação privada de ocorrências", () => {
  beforeEach(() => vi.resetAllMocks());

  it("agrupa por entrada, importa uma única vez na origem e preserva ajustes e titular pendente", async () => {
    const { context, dec } = fixture();
    const result = await preview(context, batch);
    expect(result).toMatchObject([
      {
        status: "ready",
        month: "2026-12",
        codes: [first.code, next.code],
        message: expect.stringContaining("Titular"),
      },
      { status: "ready", month: "2027-01", codes: [january.code] },
    ]);
    expect(gate).toHaveBeenCalledWith({ supabase: context.supabase });
    expect(listAll).toHaveBeenCalledWith("guia", "properties");
    expect(save).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toMatch(/Justificativa|requested|rowId|evidence/);
    const request = { batch, expected: expected(result) };
    expect((await submit(context, request)).map((g) => g.status)).toEqual(["saved", "saved"]);
    expect(save).toHaveBeenCalledTimes(2);
    expect(
      save.mock.calls.every(
        ([db, who, draft]) =>
          db === context.supabase &&
          who === actor &&
          draft.implementationId === id &&
          draft.action === "save",
      ),
    ).toBe(true);
    expect(dec.form.reason).toBe("Justificativa restrita");
    expect(dec.form.rows[0]?.extra).toBe(300);
    expect(dec.form.incidents).toMatchObject([
      { code: first.code, resolved: false, authorized: null, received: null },
      { code: next.code, destinationId: dest, resolved: false, paid: null },
    ]);
    expect((await submit(context, request)).map((g) => g.status)).toEqual(["exists", "exists"]);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("preserva um caso anterior editado e acrescenta só o ausente", async () => {
    const { context, dec } = fixture();
    const original = { ...buildIncident(first, dec.source.rows[0]!.id), paid: 1200 };
    dec.form.incidents = [original];
    const part = { version: 1, rows: [first, next] };
    const groups = await preview(context, part);
    expect(groups[0]?.message).toMatch(/1 novo registro/);
    await submit(context, { batch: part, expected: expected(groups) });
    expect(dec.form.incidents).toHaveLength(2);
    expect(dec.form.incidents[0]).toEqual(original);
  });

  it.each([
    "pix",
    "pago",
    "fechado",
    "origem",
    "item",
    "duplicada",
    "datas",
    "vínculo",
    "destino",
    "imóvel",
  ] as const)("bloqueia o grupo completo por %s, sem tocar o outro mês", async (issue) => {
    const { context, dec } = fixture();
    const selection = expected(await preview(context, batch));
    const row = dec.source.rows[0]!;
    if (issue === "pix") dec.source.pixOpen = true;
    if (issue === "pago")
      dec.source.transfers.push({ id: actor, competence: "2026-12", amount_cents: 500 });
    if (issue === "fechado") Object.assign(dec, { report: { version: 1 } });
    if (issue === "origem") dec.changed = true;
    if (issue === "item") row.item = true;
    if (issue === "duplicada") dec.source.rows.push({ ...row, id: uuid(100) });
    if (issue === "datas") row.departure = "2027-01-03";
    if (issue === "vínculo") dec.source.core = uuid(92);
    if (issue === "destino")
      listAll.mockResolvedValue([{ id: uuid(4), name: "Teste 101", status: "active" }]);
    if (issue === "imóvel") dec.source.implementationId = dest;
    const result = await submit(context, { batch, expected: selection.slice(0, 1) });
    expect(result.map((g) => g.status)).toEqual(["blocked", "blocked"]);
    expect(save).not.toHaveBeenCalled();
  });

  it("recusa alteração do arquivo e bases ou versões obsoletas depois da prévia", async () => {
    const { context, dec, jan } = fixture();
    const request = { batch, expected: expected(await preview(context, batch)) };
    dec.revision++;
    jan.basis = "b".repeat(64);
    expect((await submit(context, request)).map((g) => g.status)).toEqual(["blocked", "blocked"]);
    dec.revision--;
    jan.basis = "a".repeat(64);
    const changed = { ...batch, rows: [{ ...first, net: 30000 }, next, january] };
    const result = await submit(context, {
      batch: changed,
      expected: request.expected.slice(0, 1),
    });
    expect(result[0]?.status).toBe("blocked");
    expect(save).not.toHaveBeenCalled();
  });

  it("mantém o sucesso parcial e não expõe a mensagem de erro interna", async () => {
    const { context } = fixture();
    const request = { batch, expected: expected(await preview(context, batch)) };
    save.mockRejectedValueOnce(new Error("informação restrita"));
    const result = await submit(context, request);
    expect(result.map((g) => g.status)).toEqual(["error", "saved"]);
    expect(JSON.stringify(result)).not.toContain("informação restrita");
    read.mockRejectedValueOnce(new Error("interno"));
    expect((await preview(context, batch))[0]?.status).toBe("error");
  });

  it("rejeita arquivo com autorização, duplicata, seleção alheia e prévia não confirmada", async () => {
    const { context } = fixture();
    for (const rows of [[{ ...first, authorized: 100 }], [first, first], []])
      await expect(preview(context, { version: 1, rows })).rejects.toThrow(/arquivo/);
    const [item] = expected(await preview(context, batch));
    for (const items of [[], [item, item], [{ ...item, implementationId: dest }]])
      await expect(submit(context, { batch, expected: items })).rejects.toThrow();
    expect(save).not.toHaveBeenCalled();
  });

  it("nega leitura e gravação antes de consultar o catálogo sem papel financeiro", async () => {
    const { context } = fixture();
    gate.mockRejectedValue(new Error("conteúdo interno"));
    await expect(preview(context, batch)).rejects.toThrow(/acesso financeiro/);
    await expect(
      submit(context, {
        batch,
        expected: [{ implementationId: id, month: "2026-12", revision: 0, basis: "a".repeat(64) }],
      }),
    ).rejects.toThrow(/acesso financeiro/);
    expect(context.supabase.from).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
});
