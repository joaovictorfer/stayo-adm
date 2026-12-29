import { z } from "zod";

// Apenas dados de versão e valores. Nem o nome, nem o motivo privado, nem documentos entram no resumo.
const reservation = z.object({
  id: z.string(),
  updated_at: z.string(),
  closing_revision: z.number().nullish(),
  closing_receipt_revision: z.number().nullish(),
  closing_receipt_stale: z.boolean().nullish(),
  closing_received_cents: z.number().nullish(),
  checkin_date: z.string(),
});
const expense = z.object({
  id: z.string(),
  occurred_on: z.string(),
  amount_cents: z.number(),
  charged_to_owner: z.boolean(),
});
const payment = z.object({ id: z.string(), competence: z.string(), amount_cents: z.number() });
const order = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
export function payoutSnapshot(
  month: string,
  owner: string | null | undefined,
  fee: number | null,
  rows: unknown[],
  expenses: unknown[],
  transfers: unknown[],
) {
  const rs = reservation.array().safeParse(rows);
  const es = expense.array().safeParse(expenses);
  const ts = payment.array().safeParse(transfers);
  if (!rs.success || !es.success || !ts.success) return null;
  return JSON.stringify([
    owner,
    fee,
    rs.data
      .filter((r) => r.checkin_date.startsWith(month))
      .sort(order)
      .map((r) => [
        r.id,
        r.updated_at,
        r.closing_revision ?? 0,
        r.closing_receipt_revision ?? 0,
        r.closing_receipt_stale ?? false,
        r.closing_received_cents ?? null,
      ]),
    es.data.filter((e) => e.occurred_on.startsWith(month)).sort(order),
    ts.data.filter((t) => t.competence === month).sort(order),
  ]);
}
