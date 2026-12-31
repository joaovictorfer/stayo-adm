import { getSupabaseBrowserClient } from "../api/supabase-client";
import { getOwnerCover } from "../owner-cover.functions";
import { listExpenseReceipts } from "../payout-expense-receipts.functions";
import type { MonthlyExpense } from "./payout-monthly-data";

/** Somente na exportação administrativa. A capa e os recibos têm autorizações distintas. */
export async function getPdfExtras(
  implementationId: string,
  month: string,
  ownerId: string | null | undefined,
  expenses: MonthlyExpense[],
) {
  const db = getSupabaseBrowserClient();
  if (!db) throw new Error("Sessão indisponível. Atualize e tente novamente.");
  const eligible = expenses.filter(
    (e) => e.charged_to_owner && e.occurred_on.startsWith(month + "-") && e.amount_cents > 0,
  );
  const [owner, cover, items] = await Promise.all([
    ownerId ? db.from("owner_records").select("name").eq("id", ownerId).maybeSingle() : null,
    db.auth
      .getSession()
      .then(({ data }) => {
        const accessToken = data.session?.access_token;
        return accessToken ? getOwnerCover({ data: { implementationId, accessToken } }) : null;
      })
      .catch(() => null),
    eligible.length && ownerId
      ? listExpenseReceipts({ data: { implementationId, month, expectedOwnerId: ownerId } })
      : [],
  ]);
  if (owner?.error) throw new Error("Não foi possível conferir o titular do imóvel.");
  const receipts = items
    .filter(
      (item) =>
        item.share &&
        eligible.some(
          (e) =>
            e.id === item.expenseId &&
            e.occurred_on === item.date &&
            e.amount_cents === item.amount,
        ),
    )
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.expenseId.localeCompare(b.expenseId) ||
        a.createdAt.localeCompare(b.createdAt),
    )
    .map(({ expenseId, url, mime }) => ({ expenseId, url, mime, name: "Recibo de despesa" }));
  return { ownerName: owner?.data?.name ?? null, coverUrl: cover?.url ?? null, receipts };
}
