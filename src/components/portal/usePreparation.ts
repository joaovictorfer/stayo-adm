import { useQuery } from "@tanstack/react-query";
import { resolvePreparation } from "../../lib/api/owner-preparation";

export function usePreparation(token: string, enabled: boolean) {
  return useQuery({
    queryKey: ["owner-preparation", token],
    queryFn: () => resolvePreparation(token),
    enabled,
    retry: false,
  });
}
