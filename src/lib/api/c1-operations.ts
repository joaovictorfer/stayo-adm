import { supabase } from "../../integrations/supabase/client";
import { isReviewError, REVIEW_MESSAGE } from "../c1-review";

type TeamMember = { staff_id: string; share: number; is_lead: boolean };
type Commands = {
  c1_save_team: { p_task: string; p_team: TeamMember[]; p_assign: boolean };
  c1_apply_template: { p_task: string; p_template: string | null };
  c1_mark_clean: { p_project: string; p_staff: string; p_date: string; p_amount: number };
};

// The proposal has not been installed. Keep the pending contract out of generated types.
type PendingClient = {
  rpc<N extends keyof Commands>(
    name: N,
    args: Commands[N],
  ): PromiseLike<{
    error: null | { code?: string; message?: string };
  }>;
};

export async function atomicOperation<N extends keyof Commands>(name: N, args: Commands[N]) {
  const client = supabase as unknown as PendingClient;
  const { error } = await client.rpc(name, args);
  if (isReviewError(error)) throw new Error(REVIEW_MESSAGE);
  return error;
}
