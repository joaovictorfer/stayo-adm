import { useQuery } from "@tanstack/react-query";
import { useAuthSession } from "@/lib/auth/session";
export { ReviewNotice } from "./ReviewNoticeBadge";
import { getCurrentReviewScope } from "@/lib/c1-review-client";

// Shared by all badges. The alert is a display aid, not the write guard.
export function useReviewScope() {
  const { status, profile } = useAuthSession();
  return useQuery({
    queryKey: ["c1-review", profile?.id],
    queryFn: getCurrentReviewScope,
    enabled: status === "not_required" || (status === "authenticated" && !!profile?.active),
    refetchInterval: 30_000,
    refetchOnWindowFocus: "always",
    staleTime: 10_000,
    retry: 1,
    gcTime: 0,
  });
}
