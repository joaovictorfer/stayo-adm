import { z } from "zod";
import { administrationCents } from "./payout-statement";
import type { MonthSource, ClosedReport } from "./payout-month-document";

const amount = z.number().int().min(0).max(99999999999);
const count = z.number().int().min(0).max(10000);
const id = z.string().uuid();
const day = z.string().date();

export const incidentCauses = {
  storm: "Temporal",
  outage: "Falta de energia",
  flooding: "Alagamento",
  other: "Outra ocorrência",
};
export const incidentKinds = {
  reported: "Cancelamento a confirmar",
  request: "Pedido em aberto",
  approved: "Aceito, aguardando débito",
  refund: "Reembolso",
  cancelled: "Cancelamento",
  move: "Realocação",
  support: "Assistência ou conferência",
};

// Only facts under review enter through import. No free text, approval, expense,
// payment or target statement can be supplied in the file.
const input = z
  .object({
    implementationId: id,
    code: z.string().regex(/^RSV-\d{1,12}$/),
    arrival: day,
    departure: day,
    date: day,
    cause: z.enum(["storm", "outage", "flooding", "other"]).optional(),
    kind: z.enum(["reported", "request", "approved", "refund", "cancelled", "move", "support"]),
    net: amount,
    services: amount,
    pct: z
      .number()
      .min(0)
      .max(100)
      .refine((n) => Math.round(n * 100) / 100 === n),
    requested: amount.nullable(),
    posted: amount.nullable(),
    scheduled: amount.nullable(),
    batch: amount.nullable(),
    breakfasts: count,
    lunches: count,
    lights: count,
    estimate: amount,
    suspended: amount,
    destinationId: id.nullable(),
    movedOn: day.nullable(),
  })
  .strict();

function consistent(r: z.infer<typeof input>) {
  return (
    r.arrival < r.departure &&
    r.services <= r.net &&
    r.suspended <= r.estimate &&
    (r.posted ?? 0) + (r.scheduled ?? 0) <= r.net &&
    (r.kind === "move"
      ? !!r.destinationId &&
        r.destinationId !== r.implementationId &&
        !!r.movedOn &&
        r.movedOn >= r.arrival &&
        r.movedOn < r.departure
      : r.destinationId === null && r.movedOn === null)
  );
}
export const incidentInputSchema = input.refine(consistent);
export type IncidentInput = z.infer<typeof incidentInputSchema>;
export const incidentBatchSchema = z
  .object({
    version: z.literal(1),
    rows: incidentInputSchema.array().min(1).max(100),
  })
  .strict()
  .refine((b) => new Set(b.rows.map((r) => r.code)).size === b.rows.length);

const record = input
  .extend({
    rowId: id,
    paid: amount.nullable(),
    recovered: amount.nullable(),
    authorized: amount.nullable(),
    expenseId: id.nullable(),
    received: amount.nullable(),
    entitlement: amount.nullable(),
    limit: amount.nullable(),
    destinationReceived: amount.nullable(),
    destinationShare: amount.nullable(),
    evidence: z.boolean(),
    resolved: z.boolean(),
  })
  .strict();
export const incidentSchema = record.refine(
  (r) =>
    consistent(r) &&
    (r.kind === "move" ||
      [r.limit, r.destinationReceived, r.destinationShare].every((n) => n === null)) &&
    (r.recovered === null || r.paid === null || r.recovered <= r.paid) &&
    (!r.authorized ||
      (r.paid !== null && r.recovered !== null && r.authorized <= r.paid - r.recovered)) &&
    (!r.expenseId || !!r.authorized) &&
    (!r.resolved || !reviewIssue(r)),
);
export type Incident = z.infer<typeof record>;

export function buildIncident(row: IncidentInput, rowId: string): Incident {
  return {
    ...row,
    rowId,
    paid: null,
    recovered: null,
    authorized: null,
    expenseId: null,
    received: null,
    entitlement: null,
    limit: null,
    destinationReceived: null,
    destinationShare: null,
    evidence: false,
    resolved: false,
  };
}

export function incidentMatches(r: Incident, s: MonthSource) {
  const rows = s.rows.filter((x) => !x.item && x.code === r.code);
  const row = rows[0];
  return (
    r.implementationId === s.implementationId &&
    s.month === r.arrival.slice(0, 7) &&
    rows.length === 1 &&
    !!row &&
    row.id === r.rowId &&
    row.arrival === r.arrival &&
    row.departure === r.departure
  );
}

export function reviewIssue(r: Incident): string | null {
  if (r.kind === "reported" || r.kind === "request" || r.kind === "approved" || r.scheduled)
    return "Aguarde a decisão e a baixa do canal.";
  if (r.posted === null || (r.kind === "refund" && !r.posted))
    return "Confirme o débito do canal, inclusive zero se não houve estorno.";
  if (
    r.paid === null ||
    r.recovered === null ||
    r.authorized === null ||
    r.received === null ||
    r.entitlement === null
  )
    return "Informe os custos, créditos e direitos. Use zero quando confirmado.";
  if (r.suspended) return "Resolva os itens suspensos antes de concluir.";
  if (
    r.recovered > r.paid ||
    r.authorized > r.paid - r.recovered ||
    !!r.authorized !== !!r.expenseId
  )
    return "Confira os custos e vincule a despesa autorizada.";
  if (r.entitlement > r.net - r.posted) return "O direito excede o saldo da reserva.";
  if (
    r.kind === "move" &&
    (r.limit === null ||
      r.destinationReceived === null ||
      r.destinationShare === null ||
      r.limit > r.net - r.posted ||
      r.entitlement + r.destinationShare !== r.limit)
  )
    return "A divisão dos dois titulares deve coincidir com o limite documentado.";
  if (!r.evidence) return "Confira os extratos, comprovantes e autorizações.";
  return null;
}

// Amounts are in cents. The channel debit consumes lodging before services.
// A lot allocation is not a receipt. Nothing here changes computeStatement.
export function incidentFigures(r: IncidentInput & Partial<Incident>) {
  const adjustment = (r.posted ?? 0) + (r.scheduled ?? 0);
  const share = (net: number) => {
    const base = Math.max(0, net - r.services);
    return base - administrationCents(base, r.pct);
  };
  const ownerBefore = share(r.net),
    ownerAfter = share(r.net - adjustment),
    ownerLoss = ownerBefore - ownerAfter;
  const cost =
    r.paid != null && r.recovered != null && r.paid >= r.recovered ? r.paid - r.recovered : null;
  const balance =
    r.resolved && incidentSchema.safeParse(r).success
      ? r.entitlement! - r.authorized! - r.received!
      : null;
  return {
    ownerBefore,
    ownerAfter,
    ownerLoss,
    stayoLoss: adjustment - ownerLoss,
    cost,
    balance,
    review: r.estimate - r.suspended,
  };
}

export function incidentTotals(rows: IncidentInput[]) {
  return rows.reduce(
    (sum, r) => {
      const f = incidentFigures(r);
      sum.count++;
      sum.posted += r.posted ?? 0;
      sum.scheduled += r.scheduled ?? 0;
      if (r.kind === "request") sum.requested += r.requested ?? 0;
      sum.review += f.review;
      sum.suspended += r.suspended;
      if (r.kind !== "move") {
        sum.ownerLoss += f.ownerLoss;
        sum.stayoLoss += f.stayoLoss;
      }
      return sum;
    },
    {
      count: 0,
      posted: 0,
      scheduled: 0,
      requested: 0,
      review: 0,
      suspended: 0,
      ownerLoss: 0,
      stayoLoss: 0,
    },
  );
}

// Check the original statement against confirmed amounts, never deduct a second time.
export function incidentBlockers(
  source: MonthSource,
  rows: Incident[],
  lines: ClosedReport["lines"],
) {
  return rows.flatMap((r) => {
    const fail = (text: string) => [r.code + " · " + text];
    if (!incidentMatches(r, source)) return fail("Vínculo alterado. Confira a reserva de origem.");
    if (!r.resolved || !incidentSchema.safeParse(r).success)
      return fail("Ocorrência em conferência.");
    if (
      r.expenseId &&
      !source.expenses.some(
        (e) =>
          e.id === r.expenseId &&
          e.charged_to_owner &&
          e.amount_cents === r.authorized &&
          e.occurred_on.startsWith(source.month),
      )
    )
      return fail("A despesa autorizada diverge do lançamento.");
    const matched = lines.filter(
      (l) => l.code === r.code && l.arrival === r.arrival && l.departure === r.departure,
    );
    if (
      matched.length > 1 ||
      (matched[0]?.share ?? 0) !== r.entitlement ||
      (matched[0]?.received ?? 0) !== r.received
    )
      return fail("Concilie a cota e o recebimento na conferência mensal.");
    return [];
  });
}
