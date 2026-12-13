import { z } from "zod";
import { getSupabaseBrowserClient } from "./supabase-client";

const amountField = z.enum(["gross", "cleaning", "platform_fee", "owner_direct"]);
export type PayoutAmountField = z.infer<typeof amountField>;
export const PAYOUT_FIELD_LABEL: Record<PayoutAmountField, string> = {
  gross: "Valor bruto da reserva",
  cleaning: "Taxa de limpeza",
  platform_fee: "Taxa do canal (opcional)",
  owner_direct: "Recebido direto pelo proprietário",
};

const adjustment = z.object({
  id: z.string(),
  reservation_id: z.string(),
  reservation_code: z.string().nullable(),
  competence: z.string(),
  field: amountField,
  previous_cents: z.number().int().nullable(),
  previous_missing: z.boolean(),
  new_cents: z.number().int(),
  reason: z.string(),
  created_by_name: z.string().nullable(),
  created_at: z.string(),
});
export type PayoutAdjustment = z.infer<typeof adjustment>;
const result = z.object({ changed: z.number().int().nonnegative() });
function client() {
  const db = getSupabaseBrowserClient();
  if (!db) throw new Error("Ajustes de repasse indisponíveis. Verifique a conexão com o Admin.");
  return db;
}

/** Dupla verificação: o banco só grava se `confirm` for idêntico a `amounts`; cada mudança vira histórico imutável. */
export async function adjustPayoutAmounts(
  reservationId: string,
  amounts: Partial<Record<PayoutAmountField, number>>,
  confirm: Partial<Record<PayoutAmountField, number>>,
  reason: string,
) {
  // Não reutilizar o objeto da primeira entrada como sua própria confirmação.
  const keys = Object.keys(amounts);
  if (
    amounts === confirm ||
    keys.length === 0 ||
    keys.length !== Object.keys(confirm).length ||
    keys.some((key) => {
      const field = amountField.safeParse(key);
      if (!field.success || !Object.hasOwn(confirm, key)) return true;
      const value = amounts[field.data];
      return !Number.isSafeInteger(value) || value !== confirm[field.data];
    })
  ) {
    throw new Error("Digite os mesmos valores nas duas etapas para confirmar o ajuste.");
  }
  const { data, error } = await client().rpc("admin_adjust_payout_amounts", {
    _reservation_id: reservationId,
    _amounts: amounts,
    _confirm_amounts: confirm,
    _reason: reason,
  });
  if (error) throw new Error(error.message);
  const parsed = result.safeParse(data);
  if (!parsed.success) throw new Error("Não foi possível confirmar o ajuste. Confira o histórico.");
  return parsed.data;
}

export async function listPayoutAdjustments(implementationId: string): Promise<PayoutAdjustment[]> {
  const { data, error } = await client()
    .from("payout_reservation_adjustments")
    .select(
      "id,reservation_id,reservation_code,competence,field,previous_cents,previous_missing,new_cents,reason,created_by_name,created_at",
    )
    .eq("implementation_id", implementationId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  const parsed = adjustment.array().safeParse(data);
  if (!parsed.success) throw new Error("Não foi possível conferir o histórico de ajustes.");
  return parsed.data;
}
