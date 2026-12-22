import { z } from "zod";
import { ownerSessionId } from "../owner-portal-eligibility";

export const kindLabel = {
  forecast: "Previsão de ganho",
  earning: "Ganho apurado",
  airbnb: "Recebido da Airbnb",
  outside: "Recebido pelo titular fora da plataforma",
  pending: "A conferir (somente no ADM)",
  transfer: "Repasse da Stayo",
  deduction: "Desconto",
};
export const itemSchema = z
  .object({
    id: ownerSessionId,
    kind: z.enum(["forecast", "earning", "airbnb", "outside", "pending", "transfer", "deduction"]),
    date: z.string().date(),
    amount: z.number().int().positive().max(999999999),
    label: z
      .string()
      .trim()
      .min(1)
      .max(70)
      .regex(/^[A-Za-zÀ-ÖØ-öø-ÿ0-9 .,/()-]+$/)
      .refine((v) => /[a-zÀ-ÖØ-öø-ÿ]/i.test(v) && v.replace(/\D/g, "").length < 9),
  })
  .strict();
export const itemsSchema = z
  .array(itemSchema)
  .max(80)
  .refine((items) => new Set(items.map((i) => i.id)).size === items.length);
export type StatementItem = z.infer<typeof itemSchema>;
export const isReceipt = (kind: StatementItem["kind"]) =>
  kind === "airbnb" || kind === "outside" || kind === "transfer";
export function statementTotals(items: StatementItem[]) {
  const out = {
    forecast: 0,
    earning: 0,
    airbnb: 0,
    outside: 0,
    pending: 0,
    transfer: 0,
    deduction: 0,
  };
  for (const row of items) out[row.kind] += row.amount;
  const paid = out.airbnb + out.outside + out.transfer;
  return { ...out, paid, balance: out.earning - paid - out.deduction };
}
export const monthSchema = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const target = z.object({
  propertyId: z.string().regex(/^IMV-\d{5}$/),
  revision: hash,
  month: monthSchema,
});
const existing = target.extend({ version: hash });
export const statementCommand = z.discriminatedUnion("action", [
  target.extend({ action: z.literal("load") }).strict(),
  existing.extend({ action: z.literal("save"), items: itemsSchema }).strict(),
  existing.extend({ action: z.literal("approve"), itemId: ownerSessionId }).strict(),
  existing.extend({ action: z.literal("release"), confirmed: z.literal(true) }).strict(),
]);
export type StatementCommand = z.infer<typeof statementCommand>;
export type StatementState =
  | {
      status: "ready";
      version: string;
      items: StatementItem[];
      approved: string[];
      warnings: string[];
      published: boolean;
      hasPrevious: boolean;
      canRelease: boolean;
      saved: boolean;
    }
  | { status: "unavailable" | "denied" | "conflict" };
