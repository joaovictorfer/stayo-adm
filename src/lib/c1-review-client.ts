import { getSupabaseBrowserClient } from "./api/supabase-client";
import {
  assertNotUnderReview,
  readReviewScope,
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
