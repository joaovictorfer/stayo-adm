import { incidentBlockers, incidentSchema } from "./payout-incidents";
import { z } from "zod";
import { computeStatement, reservationSplit } from "./payout-statement";

const id = z.string().uuid();
const cents = z.number().int().min(0).max(99999999999);
const rate = z
  .number()
  .min(0)
  .max(100)
  .refine((n) => Math.round(n * 100) / 100 === n);
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const line = z.object({
  code: z.string(),
  channel: z.string(),
  arrival: z.string().date(),
  departure: z.string().date(),
  pct: rate,
  net: cents,
  fee: cents,
  share: cents,
  received: cents,
});
export const reportSchema = z.object({
  month,
  property: z.string(),
  version: z.number().int().nonnegative(),
  closedAt: z.string().datetime(),
  lines: line.array(),
  expenses: z.number().int().safe(),
  transfers: z.number().int().safe(),
  balance: z.number().int().safe(),
  preliminary: z.boolean().optional(),
});
export type ClosedReport = z.infer<typeof reportSchema>;

const baseRow = z.object({
  id,
  origin: id.nullable(),
  parent: id.nullable(),
  item: z.boolean(),
  revision: z.string(),
  code: z.string(),
  channel: z.string(),
  arrival: z.string().date(),
  departure: z.string().date(),
  pct: rate.nullable(),
  gross: cents,
  cleaning: cents,
  platform: cents,
  netted: z.boolean(),
  direct: cents.nullable(),
  fixed: z.boolean(),
  excluded: z.boolean(),
  issues: z.array(z.string()),
  pendingIdentity: z.boolean(),
  locked: z.boolean(),
});
export const sourceSchema = z.object({
  implementationId: id,
  month,
  property: z.string(),
  owner: id.nullable(),
  core: id,
  status: z.string(),
  fee: rate.nullable(),
  mode: z.string().nullable(),
  rows: baseRow.array().max(500),
  expenses: z.array(
    z.object({
      id,
      occurred_on: z.string().date(),
      amount_cents: cents,
      charged_to_owner: z.boolean(),
    }),
  ),
  transfers: z.array(z.object({ id, competence: month, amount_cents: cents })),
  pixOpen: z.boolean(),
});
export type MonthSource = z.infer<typeof sourceSchema>;
type Basis = MonthSource["rows"][number];
const entry = z
  .object({
    id,
    gross: cents.nullable(),
    extra: cents,
    platform: cents.nullable(),
    cleaning: cents.nullable(),
    received: cents.nullable(),
    exclude: z.boolean(),
    checked: z.boolean(),
  })
  .strict();
export const formSchema = z
  .object({
    fee: rate.nullable(),
    rows: entry.array().max(500),
    incidents: incidentSchema
      .array()
      .max(500)
      .refine((rows) => {
        const ids = rows.flatMap((r) => (r.expenseId ? [r.expenseId] : []));
        return (
          new Set(rows.map((r) => r.rowId)).size === rows.length &&
          new Set(rows.map((r) => r.code)).size === rows.length &&
          new Set(ids).size === ids.length
        );
      })
      .optional(),
    reason: z.string().trim().max(240),
  })
  .strict();
export type MonthForm = z.infer<typeof formSchema>;
export type Entry = MonthForm["rows"][number];
export const selectionSchema = z.object({ implementationId: id, month }).strict();
export const saveSchema = selectionSchema.extend({
  revision: z.number().int().nonnegative(),
  basis: z.string().length(64),
  action: z.enum(["save", "close", "reopen"]),
  form: formSchema,
});
export type ClosingInput = z.infer<typeof saveSchema>;

export function initialForm(source: MonthSource): MonthForm {
  return {
    fee: source.fee,
    reason: "",
    rows: source.rows.map((r) => {
      const open = (key: string) => r.issues.includes(key) || r.issues.includes("classify:" + key);
      return {
        id: r.id,
        exclude: r.excluded,
        checked: false,
        extra: 0,
        gross: open("gross") ? null : r.gross,
        cleaning: open("cleaning") ? null : r.cleaning,
        platform: open("platform_fee") ? null : r.platform,
        received: r.direct,
      };
    }),
  };
}

export function canRemove(r: Basis, source: MonthSource) {
  return (
    !r.item &&
    !r.locked &&
    !r.fixed &&
    !r.excluded &&
    !(r.direct ?? 0) &&
    !source.rows.some((other) => other.parent === r.id)
  );
}

export function reconcileForm(before: MonthSource, form: MonthForm, now: MonthSource) {
  const fresh = initialForm(now);
  if (
    before.implementationId !== now.implementationId ||
    before.month !== now.month ||
    before.owner !== now.owner ||
    before.core !== now.core
  ) {
    // When the first owner is linked, keep the operational case only and
    // require fresh holder-specific evidence and amounts.
    if (
      before.owner === null &&
      now.owner &&
      before.implementationId === now.implementationId &&
      before.month === now.month &&
      before.core === now.core &&
      form.incidents?.length
    )
      fresh.incidents = form.incidents.map((r) => ({
        ...r,
        resolved: false,
        evidence: false,
        authorized: null,
        expenseId: null,
        received: null,
        entitlement: null,
        limit: null,
        destinationReceived: null,
        destinationShare: null,
      }));
    return fresh;
  }
  const old = new Map(before.rows.map((row, i) => [row.id, { row, entry: form.rows[i] }]));
  return {
    ...fresh,
    ...(form.incidents?.length
      ? {
          incidents: form.incidents.map((r) => {
            const prev = old.get(r.rowId)?.row;
            const next = now.rows.find((x) => x.id === r.rowId);
            return !next ||
              JSON.stringify(prev) !== JSON.stringify(next) ||
              before.fee !== now.fee ||
              JSON.stringify(before.expenses) !== JSON.stringify(now.expenses)
              ? { ...r, resolved: false, evidence: false }
              : r;
          }),
        }
      : {}),
    reason: form.reason,
    fee: before.fee === now.fee ? form.fee : fresh.fee,
    rows: fresh.rows.map((row, i) => {
      const prev = old.get(row.id);
      return prev?.entry && JSON.stringify(prev.row) === JSON.stringify(now.rows[i])
        ? prev.entry
        : row;
    }),
  };
}

export function calculateClosing(source: MonthSource, form: MonthForm) {
  if (
    source.rows.length !== form.rows.length ||
    new Set(source.rows.map((r) => r.id)).size !== source.rows.length
  )
    throw new Error("Lista de reservas desatualizada.");
  const blockers: string[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  const original = initialForm(source);
  let adjusted = form.fee !== source.fee;
  if (!source.owner) blockers.push("Vincule o proprietário na ficha do imóvel.");
  if (source.transfers.length) blockers.push("Mês protegido por repasse registrado.");
  if (source.pixOpen) blockers.push("Há um Pix em aberto para o mês.");
  if (!source.rows.length && !source.expenses.some((e) => e.charged_to_owner))
    blockers.push("Mês sem lançamentos.");
  if (!["ativo", "em_implantacao", "prospect"].includes(source.status))
    blockers.push("Confira a situação da ficha.");
  if (source.status !== "ativo") warnings.push("Ficha ainda não ativa.");
  const lines: ClosedReport["lines"] = [];
  const projected: {
    row: import("./payout-statement").StatementReservation & { checkout_date: string };
    item: boolean;
  }[] = [];
  for (const [i, r] of source.rows.entries()) {
    const draft = form.rows[i];
    if (!draft || draft.id !== r.id) throw new Error("A ordem das reservas mudou.");
    const title = r.code || r.arrival;
    const fail = (message: string) => errors.push(title + " · " + message);
    const { gross, platform, cleaning, received, extra, exclude } = draft;
    const first = original.rows[i]!;
    const changed =
      exclude !== first.exclude ||
      gross !== first.gross ||
      extra !== first.extra ||
      platform !== first.platform ||
      cleaning !== first.cleaning ||
      received !== first.received;
    if (changed || draft.checked) adjusted = true;
    if (r.excluded) {
      if (changed) fail("Confira a substituição da reserva original.");
      continue;
    }
    if (exclude) {
      if (!canRemove(r, source) || received !== 0 || extra !== 0)
        fail("Confirme que não há crédito ou extra vinculado antes de retirar.");
      continue;
    }
    if (r.locked) fail("Revise o vínculo e atualize a reserva no Guia.");
    if (r.fixed && r.direct !== received)
      fail("O crédito confirmado na origem precisa ser preservado.");
    if (r.item && changed) fail("Revise o lançamento em Extras.");
    if (r.pendingIdentity) warnings.push(title + " · titular a conferir.");
    const pct = r.pct ?? form.fee;
    if (pct === null) fail("Informe a administração.");
    if (gross === null) fail("Informe o bruto.");
    if (platform === null) fail("Informe a tarifa do canal.");
    if (cleaning === null) fail("Informe a limpeza com enxoval.");
    if (received === null) fail("Confirme quanto o proprietário recebeu.");
    if (r.issues.includes("inconsistent") && !draft.checked)
      fail("Confira os valores divergentes.");
    if (
      gross === null ||
      platform === null ||
      cleaning === null ||
      received === null ||
      pct === null
    )
      continue;
    if (gross + extra > 99999999999 || cleaning + (r.netted ? 0 : platform) > gross + extra) {
      fail("As deduções ou o total são inválidos.");
      continue;
    }
    // Projeção exclusiva do documento. Nunca muda reservas, baixas, contratos ou Pix.
    const row = {
      checkin_date: r.arrival,
      checkout_date: r.departure,
      payout_flow: "stayo" as const,
      gross_cents: gross + extra,
      cleaning_cents: cleaning,
      platform_fee_cents: platform,
      owner_direct_cents: 0,
      notes: "[admin-pct:" + pct + "]" + (r.netted ? "[fee-netted]" : ""),
    };
    const split = reservationSplit(row, pct);
    if (split.owner === null || split.stayo === null) throw new Error("Percentual inválido.");
    if (received > split.owner) fail("Valor recebido maior que a cota do proprietário.");
    if (
      !r.item &&
      projected.some(
        (p) => !p.item && p.row.checkin_date < r.departure && r.arrival < p.row.checkout_date,
      )
    )
      fail("Estadias sobrepostas. Confira as reservas.");
    projected.push({ row, item: r.item });
    lines.push({
      code: r.code,
      channel: r.channel,
      arrival: r.arrival,
      departure: r.departure,
      pct,
      net: split.base,
      fee: split.stayo,
      share: split.owner,
      received,
    });
  }
  if (
    !lines.length &&
    !errors.length &&
    source.rows.length &&
    !source.expenses.some((e) => e.charged_to_owner)
  )
    blockers.push("Nenhuma reserva incluída no mês.");
  const statement = computeStatement(
    source.month,
    form.fee,
    projected.map((p) => p.row),
    source.expenses,
    source.transfers,
  );
  const received = lines.reduce((sum, l) => sum + l.received, 0);
  if (adjusted && form.reason.trim().length < 5) blockers.push("Indique o motivo do ajuste.");
  if (lines.some((l) => !l.arrival.startsWith(source.month)))
    errors.push("Reserva fora do mês de entrada.");
  const incidentIssues = incidentBlockers(source, form.incidents ?? [], lines);
  blockers.push(...incidentIssues);
  const balance = statement.balance - received;
  if (
    !Number.isSafeInteger(balance) ||
    statement.ownerShare !== lines.reduce((sum, l) => sum + l.share, 0)
  )
    errors.push("A composição do saldo diverge das reservas.");
  return {
    errors,
    blockers,
    incidentIssues,
    warnings,
    lines,
    adjusted,
    received,
    share: statement.ownerShare,
    expenses: statement.expenseTotal,
    transfers: statement.transferred,
    balance,
  };
}
