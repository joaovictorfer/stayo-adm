import { useQuery } from "@tanstack/react-query";
import { getAdminCoverState } from "../../lib/api/implementation-covers";

/** URL assinada da capa efetiva, para exibição interna (ficha). */
export function useAdminCoverUrl(implementationId: string | undefined): string | null {
  const q = useQuery({
    queryKey: ["implementation-cover", implementationId],
    queryFn: () => getAdminCoverState(implementationId!),
    enabled: Boolean(implementationId),
  });
  const s = q.data;
  if (!s) return null;
  if (s.source === "implementation") return s.implementationUrl;
  if (s.source === "condominium" && s.condominium?.externalAllowed) return s.condominium.url;
  return null;
}
