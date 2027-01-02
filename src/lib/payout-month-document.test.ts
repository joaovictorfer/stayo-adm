import { buildIncident, incidentFigures, incidentSchema, incidentTotals } from "./payout-incidents";
import { describe, expect, it } from "vitest";
import {
  calculateClosing,
  canRemove,
  formSchema,
  initialForm,
  reconcileForm,
  saveSchema,
  sourceSchema,
  type MonthForm,
  type MonthSource,
} from "./payout-month-document";

// Identificadores sintéticos. Todos os valores monetários estão em centavos.
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
type Row = MonthSource["rows"][number];
function row(n: number, patch: Partial<Row> = {}): Row {
  return {
    id: uuid(n),
    origin: uuid(n + 100),
    parent: null,
    item: false,
    revision: "1",
    code: "TESTE-" + n,
    channel: "airbnb",
    arrival: "2026-12-24",
    departure: "2026-12-26",
    pct: null,
    gross: 100000,
    cleaning: 10000,
    platform: 5000,
    netted: false,
    direct: 0,
    fixed: false,
    excluded: false,
    issues: [],
    pendingIdentity: false,
    locked: false,
    ...patch,
  };
}

function source(patch: Partial<MonthSource> = {}): MonthSource {
  return sourceSchema.parse({
    implementationId: uuid(20),
    month: "2026-12",
    property: "Teste",
    owner: uuid(21),
    core: uuid(22),
    status: "ativo",
    fee: 20,
    mode: "day10_report",
    rows: [row(1)],
    expenses: [],
    transfers: [],
    pixOpen: false,
    ...patch,
  });
}

function review(s: MonthSource, form: MonthForm = initialForm(s)) {
  // O servidor recebe a forma canônica do schema, inclusive após recarregar um rascunho.
  return calculateClosing(s, formSchema.parse(form));
}

describe("fechamento mensal por entrada", () => {
  it("B406 soma a parte recebida pela Stayo uma vez e aguarda a limpeza antes da divisão", () => {
    const s = source({
      fee: null,
      mode: null,
      rows: [
        row(1, { gross: 257319, cleaning: 29000, platform: 46865 }),
        row(2, {
          arrival: "2026-12-26",
          departure: "2027-01-03",
          gross: 50000,
          cleaning: 0,
          platform: 9106,
          issues: ["classify:cleaning"],
        }),
      ],
    });
    const form = initialForm(s);
    expect(form.fee).toBeNull();
    expect(form.rows[1]?.cleaning).toBeNull();
    expect(review(s, form).errors.join(" ")).toMatch(/administração/);
    form.fee = 20;
    form.rows[1]!.extra = 450000;
    form.reason = "Parcela direta conferida";
    const partial = review(s, form);
    expect(partial.errors.join(" ")).toMatch(/limpeza/);
    expect(partial.lines[0]?.share).toBe(145163);
    form.rows[1]!.cleaning = 30000; // Hipótese do teste, sem valor padrão no produto.
    const result = review(s, form);
    expect(result).toMatchObject({
      errors: [],
      blockers: [],
      share: 513878,
      received: 0,
      balance: 513878,
    });
    expect(result.lines[1]).toMatchObject({ net: 460894, fee: 92179, share: 368715 });
    expect(s.rows[1]).toMatchObject({ gross: 50000, cleaning: 0, issues: ["classify:cleaning"] });
    expect(s.fee).toBeNull();
  });

  it("A303 deduz limpeza e enxoval uma única vez", () => {
    const s = source({
      rows: [
        row(1, { gross: 310000, platform: 56460, cleaning: 0, issues: ["classify:cleaning"] }),
      ],
    });
    const form = initialForm(s);
    form.rows[0]!.cleaning = 25000;
    expect(review(s, form).blockers.join(" ")).toMatch(/motivo/);
    form.reason = "Limpeza com enxoval";
    expect(review(s, form)).toMatchObject({
      errors: [],
      blockers: [],
      lines: [{ net: 228540, fee: 45708, share: 182832 }],
    });
  });

  it("B502 mantém o cálculo por reserva e a virada de ano sem inventar ajustes após a validação", () => {
    const s = source({
      rows: [
        row(1, { departure: "2026-12-28", gross: 334416, platform: 60907, cleaning: 30000 }),
        row(2, {
          arrival: "2026-12-30",
          departure: "2027-01-02",
          gross: 374160,
          platform: 68145,
          cleaning: 30000,
        }),
      ],
    });
    expect(review(s)).toMatchObject({
      adjusted: false,
      errors: [],
      blockers: [],
      balance: 415619,
      lines: [
        { net: 243509, fee: 48702, share: 194807 },
        { net: 276015, fee: 55203, share: 220812 },
      ],
    });
  });

  it("aceita taxas e recebimento zero somente após esclarecimento dos campos abertos", () => {
    const s = source({
      fee: null,
      rows: [
        row(1, {
          issues: ["classify:platform_fee", "classify:cleaning"],
          direct: null,
          cleaning: 0,
          platform: 0,
        }),
      ],
    });
    const form = initialForm(s);
    expect(form.rows[0]).toMatchObject({ received: null, platform: null, cleaning: null });
    expect(review(s, form).errors.join(" ")).toMatch(/recebeu/);
    form.fee = 0;
    form.reason = "Isenção confirmada";
    Object.assign(form.rows[0]!, { platform: 0, cleaning: 0, received: 0 });
    expect(review(s, form)).toMatchObject({
      errors: [],
      blockers: [],
      balance: 100000,
      lines: [{ fee: 0 }],
    });
  });

  it("desconta crédito parcial depois da divisão e apenas despesas do proprietário no mês", () => {
    const s = source({
      expenses: [
        { id: uuid(51), occurred_on: "2026-12-31", charged_to_owner: true, amount_cents: 3000 },
        { id: uuid(52), occurred_on: "2026-12-01", charged_to_owner: false, amount_cents: 7800 },
        { id: uuid(53), occurred_on: "2026-11-30", charged_to_owner: true, amount_cents: 55555 },
      ],
    });
    const form = initialForm(s);
    form.rows[0]!.received = 40000;
    form.reason = "Extrato do canal";
    expect(review(s, form)).toMatchObject({
      errors: [],
      blockers: [],
      share: 68000,
      received: 40000,
      expenses: 3000,
      balance: 25000,
    });
    form.rows[0]!.received = 68001;
    expect(review(s, form).errors.join(" ")).toMatch(/maior/);
  });

  it("preserva taxa individual, tarifa já líquida e quitação direta comprovada", () => {
    const s = source({ rows: [row(1, { netted: true, pct: 10, direct: 81000, fixed: true })] });
    expect(review(s)).toMatchObject({
      errors: [],
      blockers: [],
      share: 81000,
      received: 81000,
      balance: 0,
    });
    const form = initialForm(s);
    form.rows[0]!.received = 0;
    expect(review(s, form).errors.join(" ")).toMatch(/preservado/);
    form.rows[0]!.exclude = true;
    expect(review(s, form).errors.length).toBeGreaterThan(0);
  });

  it("não concede novo fechamento quando há repasse registrado, Pix aberto ou ausência de proprietário", () => {
    const s = source({ transfers: [{ id: uuid(51), competence: "2026-12", amount_cents: 68000 }] });
    expect(review(s).balance).toBe(0);
    expect(review(s).blockers.join(" ")).toMatch(/repasse/);
    expect(review(source({ pixOpen: true })).blockers.join(" ")).toMatch(/Pix/);
    expect(review(source({ owner: null })).blockers.join(" ")).toMatch(/proprietário/);
  });

  it("retira do documento e restaura a reserva sem modificar a origem", () => {
    const s = source({
      rows: [row(1), row(2, { arrival: "2026-12-26", departure: "2026-12-27" })],
    });
    const form = initialForm(s);
    form.rows[0]!.exclude = true;
    form.reason = "Fora do contrato";
    expect(review(s, form)).toMatchObject({
      errors: [],
      blockers: [],
      balance: 68000,
      lines: [{ code: "TESTE-2" }],
    });
    form.rows[0]!.exclude = false;
    expect(review(s, form)).toMatchObject({ errors: [], blockers: [], balance: 136000 });
    expect(s.rows[0]?.excluded).toBe(false);
  });

  it("não retira nem edita extra vinculado e impede a remoção da estadia correspondente", () => {
    const parent = row(1);
    const extra = row(2, {
      parent: parent.id,
      item: true,
      origin: null,
      gross: 20000,
      cleaning: 0,
      platform: 0,
    });
    const s = source({ rows: [parent, extra] });
    expect(review(s)).toMatchObject({ errors: [], blockers: [], balance: 84000 });
    for (const [i, line] of s.rows.entries()) {
      expect(canRemove(line, s)).toBe(false);
      const form = initialForm(s);
      form.rows[i]!.exclude = true;
      expect(review(s, form).errors.length).toBeGreaterThan(0);
    }
    const edited = initialForm(s);
    edited.rows[1]!.gross = 40000;
    expect(review(s, edited).errors.join(" ")).toMatch(/Extras/);
  });

  it("exige validação de divergência e recusa deduções superiores ao total", () => {
    const s = source({ rows: [row(1, { issues: ["inconsistent"] })] });
    const form = initialForm(s);
    expect(review(s, form).errors.join(" ")).toMatch(/divergentes/);
    form.rows[0]!.checked = true;
    form.reason = "Conferência manual";
    expect(review(s, form)).toMatchObject({ errors: [], blockers: [] });
    form.rows[0]!.cleaning = 95001;
    expect(review(s, form).errors.join(" ")).toMatch(/deduções/);
  });

  it("recusa mudança de competência, sobreposição e origem protegida", () => {
    const outside = source({ rows: [row(1, { arrival: "2026-11-30", departure: "2026-12-03" })] });
    expect(review(outside).errors.join(" ")).toMatch(/mês de entrada/);
    expect(review(source({ rows: [row(1), row(2)] })).errors.join(" ")).toMatch(/sobrepostas/);
    expect(review(source({ rows: [row(1, { locked: true })] })).errors.length).toBeGreaterThan(0);
  });

  it("rejeita valores negativos, centavos fracionários, taxa inválida e dados de autoridade injetados", () => {
    const form = initialForm(source());
    for (const field of ["gross", "cleaning", "platform", "extra", "received"]) {
      for (const value of [-1, 0.5, Number.MAX_SAFE_INTEGER, NaN])
        expect(
          formSchema.safeParse({ ...form, rows: [{ ...form.rows[0], [field]: value }] }).success,
        ).toBe(false);
    }
    for (const fee of [-1, 101, 0.001])
      expect(formSchema.safeParse({ ...form, fee }).success).toBe(false);
    const command = {
      implementationId: uuid(20),
      month: "2026-12",
      revision: 0,
      basis: "a".repeat(64),
      action: "close",
      form,
    };
    expect(saveSchema.safeParse(command).success).toBe(true);
    expect(saveSchema.safeParse({ ...command, balance: 99999999 }).success).toBe(false);
    expect(
      formSchema.safeParse({ ...form, rows: [{ ...form.rows[0], fixed: false }] }).success,
    ).toBe(false);
  });

  it("recusa lista adulterada, reordenada ou incompleta", () => {
    const s = source({ rows: [row(1), row(2)] });
    const form = initialForm(s);
    expect(() => review(s, { ...form, rows: [] })).toThrow();
    expect(() => review(s, { ...form, rows: [...form.rows].reverse() })).toThrow();
    form.rows[1]!.id = uuid(90);
    expect(() => review(s, form)).toThrow();
    expect(() => review(source({ rows: [row(1), row(1)] }))).toThrow();
  });
});

describe("reconciliação do rascunho", () => {
  it("preserva por ID apenas o que segue idêntico após uma atualização", () => {
    const before = source({ rows: [row(1), row(2)] });
    const form = initialForm(before);
    form.reason = "Ajustes pelo extrato";
    form.fee = 15;
    form.rows[0]!.extra = 3500;
    form.rows[1]!.received = 9000;
    const now = source({ rows: [row(2, { revision: "2", gross: 80000 }), row(1), row(3)] });
    const updated = reconcileForm(before, form, now);
    expect(updated.reason).toBe(form.reason);
    expect(updated.fee).toBe(15);
    expect(updated.rows[0]).toMatchObject({ id: uuid(2), received: 0, gross: 80000 });
    expect(updated.rows[1]).toMatchObject({ id: uuid(1), extra: 3500 });
    expect(updated.rows[2]).toEqual(initialForm(now).rows[2]);
    expect(reconcileForm(before, form, source({ fee: 25 })).fee).toBe(25);
  });

  it.each([
    { month: "2027-01" },
    { implementationId: uuid(99) },
    { owner: uuid(98) },
    { core: uuid(97) },
  ])("não transporta informações entre competências ou vínculos diferentes", (patch) => {
    const before = source();
    const form = initialForm(before);
    form.rows[0]!.extra = 30000;
    form.reason = "Motivo do ajuste";
    form.fee = 25;
    const after = source(patch);
    expect(reconcileForm(before, form, after)).toEqual(initialForm(after));
  });
});

describe("Apuração por reserva", () => {
  const r = row(1, { code: "RSV-90100" });
  const s = source({ rows: [r] });
  const draft = buildIncident(
    {
      implementationId: s.implementationId,
      code: r.code,
      arrival: r.arrival,
      departure: r.departure,
      date: r.arrival,
      kind: "request",
      cause: "storm",
      net: 95000,
      services: 10000,
      pct: 20,
      requested: 50000,
      posted: null,
      scheduled: null,
      batch: 68000,
      breakfasts: 2,
      lunches: 1,
      lights: 1,
      estimate: 20000,
      suspended: 10000,
      destinationId: null,
      movedOn: null,
    },
    r.id,
  );
  const confirmed = {
    ...draft,
    kind: "support" as const,
    suspended: 0,
    posted: 0,
    received: 0,
    paid: 10000,
    recovered: 2000,
    authorized: 0,
    entitlement: 68000,
    evidence: true,
    resolved: true,
  };
  it("não soma o pedido, a estimativa ou o lote ao saldo e bloqueia o fechamento", () => {
    const result = review(s, { ...initialForm(s), incidents: [draft] });
    expect(result.balance).toBe(review(s).balance);
    expect(result.blockers.join(" ")).toContain("Ocorrência");
    expect(incidentFigures(draft)).toMatchObject({
      balance: null,
      cost: null,
      review: 10000,
      ownerLoss: 0,
    });
    expect(incidentTotals([draft])).toMatchObject({
      requested: 50000,
      posted: 0,
      scheduled: 0,
      suspended: 10000,
    });
    expect(incidentSchema.safeParse({ ...draft, resolved: true }).success).toBe(false);
  });
  it("simula o débito parcial e integral, limitando os serviços ao restante", () => {
    const partial = { ...draft, kind: "refund" as const, posted: 20000, scheduled: 5000 };
    expect(incidentFigures(partial)).toMatchObject({
      ownerBefore: 68000,
      ownerAfter: 48000,
      ownerLoss: 20000,
      stayoLoss: 5000,
    });
    expect(incidentFigures({ ...partial, posted: 90000 })).toMatchObject({
      ownerAfter: 0,
      ownerLoss: 68000,
      stayoLoss: 27000,
    });
    expect(incidentFigures({ ...partial, posted: 91000, scheduled: null })).toMatchObject({
      ownerAfter: 0,
      stayoLoss: 23000,
    });
    expect(incidentSchema.safeParse({ ...partial, posted: 95000 }).success).toBe(false);
  });
  it("exige extrato e valor já lançado, sem duplicar a despesa aprovada", () => {
    const exp = {
      id: uuid(31),
      occurred_on: r.arrival,
      charged_to_owner: true,
      amount_cents: 8000,
    };
    const now = { ...s, expenses: [exp] };
    const checked = { ...confirmed, authorized: 8000, expenseId: exp.id };
    const form = { ...initialForm(now), incidents: [checked] };
    expect(incidentFigures(checked)).toMatchObject({ cost: 8000, balance: 60000 });
    expect(review(now, form)).toMatchObject({ balance: 60000, blockers: [] });
    expect(review(s, form).incidentIssues.join(" ")).toMatch(/despesa/);
    expect(
      review(now, { ...form, incidents: [{ ...checked, received: 100 }] }).incidentIssues,
    ).toHaveLength(1);
    for (const patch of [
      { evidence: false },
      { received: null },
      { scheduled: 1 },
      { authorized: 9000 },
      { recovered: 11000 },
      { posted: null },
    ])
      expect(incidentSchema.safeParse({ ...checked, ...patch }).success).toBe(false);
    expect(
      formSchema.safeParse({
        ...form,
        incidents: [checked, { ...checked, code: "RSV-90200", rowId: uuid(2) }],
      }).success,
    ).toBe(false);
  });
  it("impede dupla receita e exige os dois extratos na realocação", () => {
    const m = {
      ...confirmed,
      kind: "move" as const,
      destinationId: uuid(4),
      movedOn: r.arrival,
      limit: 68000,
      destinationReceived: 0,
      destinationShare: 20000,
      entitlement: 48000,
    };
    expect(incidentSchema.safeParse(m).success).toBe(true);
    for (const patch of [
      { destinationId: s.implementationId },
      { movedOn: r.departure },
      { destinationReceived: null },
      { limit: 96000, destinationShare: 48000 },
      { destinationShare: 20001 },
    ])
      expect(incidentSchema.safeParse({ ...m, ...patch }).success).toBe(false);
  });
  it("preserva a ocorrência, reabre a conferência e não leva aprovações para outro vínculo", () => {
    const form = { ...initialForm(s), incidents: [confirmed] };
    for (const updated of [
      { ...s, rows: [] },
      { ...s, rows: [{ ...r, revision: "2" }] },
    ]) {
      const next = reconcileForm(s, form, updated);
      expect(next.incidents?.[0]).toMatchObject({ resolved: false, evidence: false });
      expect(review(updated, next).incidentIssues).toHaveLength(1);
    }
    expect(reconcileForm({ ...s, owner: null }, form, s).incidents?.[0]).toMatchObject({
      received: null,
      entitlement: null,
      resolved: false,
    });
    expect(reconcileForm(s, form, { ...s, owner: uuid(83) }).incidents).toBeUndefined();
  });
});
