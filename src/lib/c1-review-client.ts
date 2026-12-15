import { getSupabaseBrowserClient } from "./api/supabase-client";
import {
  assertNotUnderReview,
  readReviewScope,
  readFinancialScope,
  REVIEW_UNAVAILABLE,
  type ReviewScope,
  type ReviewTarget,
} from "./c1-review";

export async function getCurrentReviewScope(): Promise<ReviewScope> {
  const client = getSupabaseBrowserClient();
  // Existing local fixture adapter has no cloud data or cloud writers.
  if (!client)
    return {
      active: false,
      implementation_ids: [],
      core_property_ids: [],
      reservation_ids: [],
      central_reservation_ids: [],
      task_ids: [],
    };
  return readReviewScope(client);
}

/** Never authorize a download or a write against a cached display result. */
export async function checkReviewSelection(targets: readonly ReviewTarget[]) {
  const scope = await getCurrentReviewScope();
  for (const target of targets) assertNotUnderReview(scope, target);
}

/** Financial exports remain on hold after the operational restart. No offline fallback. */
export async function getFinancialReviewScope(): Promise<ReviewScope> {
  const client = getSupabaseBrowserClient();
  if (!client) throw new Error(REVIEW_UNAVAILABLE);
  return readFinancialScope(client);
}

export async function checkFinancialSelection(targets: readonly ReviewTarget[]) {
  const scope = await getFinancialReviewScope();
  if (!targets.length) throw new Error(REVIEW_UNAVAILABLE);
  for (const target of targets) assertNotUnderReview(scope, target);
}

interface ExportReferences {
  project: string;
  code: string;
  reservations: string[];
  expenses: string[];
  transfers: string[];
  receipts: string[];
}

/** Always check the whole set against rows visible to the signed-in financial operator. */
export async function checkPayoutExport(
  targets: readonly ReviewTarget[],
  sections: ExportReferences[],
) {
  await checkFinancialSelection(targets);
  const client = getSupabaseBrowserClient() as unknown as {
    rpc(
      name: "c1_payout_export_allowed",
      args: { p_sections: ExportReferences[] },
    ): PromiseLike<{ data: unknown; error: unknown }>;
  } | null;
  if (client) {
    try {
      const { data, error } = await client.rpc("c1_payout_export_allowed", {
        p_sections: sections,
      });
      if (!error && data === true) return;
    } catch {
      // Do not include an upstream error body or any signed resource in the UI.
    }
  }
  throw new Error("Emissão indisponível. Confira os vínculos e o acesso financeiro.");
}
