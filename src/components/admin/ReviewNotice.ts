import { useQuery } from "@tanstack/react-query";
import { useAuthSession } from "@/lib/auth/session";
import { getCurrentReviewScope, getFinancialReviewScope } from "@/lib/c1-review-client";
import type { ReviewScope } from "@/lib/c1-review";
export { ReviewNotice, ReviewStatus } from "./ReviewNoticeBadge";

type ReviewQuery = {
  data: ReviewScope | undefined;
  isPending: boolean;
  isFetching: boolean;
  isError: boolean;
  isPaused: boolean;
};

// A failed refresh can still contain the last successful response.
// Never present that cached result as current confirmation.
export function currentReview(query: ReviewQuery, enabled: boolean, authenticating: boolean) {
  const isPending =
    authenticating || (enabled && !query.isPaused && (query.isPending || query.isFetching));
  const isError = !isPending && (!enabled || query.isPaused || query.isError || !query.data);
  const unavailable = isPending || isError;
  return { isPending, isError, unavailable, data: unavailable ? undefined : query.data };
}

// Display state only. Mutations still recheck at the API and database.
export function useReviewScope(mode: "operational" | "financial" = "operational") {
  const { status, profile } = useAuthSession();
  const enabled = status === "not_required" || (status === "authenticated" && !!profile?.active);
  const query = useQuery({
    queryKey: ["c1-review", profile?.id, status, mode],
    queryFn: mode === "financial" ? getFinancialReviewScope : getCurrentReviewScope,
    enabled,
    refetchInterval: 30_000,
    refetchOnWindowFocus: "always",
    staleTime: 10_000,
    retry: 1,
    gcTime: 0,
  });
  return {
    ...currentReview(query, enabled, status === "loading"),
    refetch: () => (enabled ? query.refetch() : window.location.reload()),
  };
}
