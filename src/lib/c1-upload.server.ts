import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { isReviewError, REVIEW_MESSAGE, REVIEW_UNAVAILABLE } from "./c1-review";

type Effect =
  "receipt" | "charge" | "checklist" | "project" | "vf" | "attachment" | "owner" | "owner_task";
type Result = PromiseLike<{ data: unknown; error: unknown }>;
interface LeaseClient {
  rpc(name: "c1_begin_upload", params: { p_kind: Effect; p_id: string | null }): Result;
  rpc(name: "c1_end_upload", params: { p_lease: string }): Result;
}

/**
 * Run only after normal caller authorization and server-side identity checks.
 * An unresolved external effect retains its lease for operator reconciliation.
 * A null lease means Postgres verified this operation is outside the scope.
 */
export async function withReviewLease<T>(
  kind: Effect,
  id: string | null,
  run: () => Promise<T>,
): Promise<T> {
  const db = supabaseAdmin as unknown as LeaseClient;
  const { data, error } = await db.rpc("c1_begin_upload", { p_kind: kind, p_id: id });
  if (error) throw new Error(isReviewError(error) ? REVIEW_MESSAGE : REVIEW_UNAVAILABLE);
  const lease = z.string().uuid().nullable().safeParse(data);
  if (!lease.success) throw new Error(REVIEW_UNAVAILABLE);
  const result = await run();
  if (lease.data) {
    const release = await db.rpc("c1_end_upload", { p_lease: lease.data });
    if (release.error) throw new Error("Operação pendente de conferência. Não repita o envio.");
  }
  return result;
}
