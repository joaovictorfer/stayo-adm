import { getSupabaseBrowserClient } from "./supabase-client";
import { z } from "zod";

export const payoutItemLabels = {
  extension: "Prorrogação",
  extra: "Extra da hospedagem",
  cancellation: "Taxa de cancelamento",
  no_show: "Não comparecimento",
  note: "Observação no relatório",
};
export type PayoutItemKind = keyof typeof payoutItemLabels;

export async function savePayoutItem(item: {
  itemId: string;
  revision: number;
  projectId: string;
  sourceId: string | null;
  code: string;
  date: string;
  kind: PayoutItemKind;
  nights: number;
  cents: number;
  percent: number;
  note: string;
  reason: string;
  voided: boolean;
  confirmation: number;
}) {
  if (item.cents !== item.confirmation || !Number.isSafeInteger(item.cents))
    throw new Error("A confirmação não confere.");
  const db = getSupabaseBrowserClient();
  if (!db) throw new Error("Conexão indisponível.");
  const result = await db.rpc("admin_save_payout_item", {
    p_item_id: item.itemId,
    p_revision: item.revision,
    p_project: item.projectId,
    p_source: item.sourceId,
    p_code: item.code,
    p_date: item.date,
    p_kind: item.kind,
    p_nights: item.nights,
    p_cents: item.cents,
    p_pct: item.percent,
    p_note: item.note,
    p_reason: item.reason,
    p_void: item.voided,
    p_confirm_cents: item.confirmation,
  });
  if (result.error) {
    if (result.error.code === "P0001") throw new Error(result.error.message);
    throw new Error(
      "Não foi possível confirmar a gravação. Recarregue o fechamento antes de tentar novamente.",
    );
  }
  if (!z.literal(item.revision + 1).safeParse(result.data).success)
    throw new Error("Confira a revisão atual do lançamento antes de tentar novamente.");
}
