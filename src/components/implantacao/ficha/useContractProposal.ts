import { useQuery } from "@tanstack/react-query";
import { commercialProposalsApi } from "@/lib/api/commercial-proposals";
import { contractImplementationTerms } from "@/lib/contract-implementation-fee";

export function useContractProposal(implementationId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["commercial-proposals", implementationId],
    queryFn: () => commercialProposalsApi.list(implementationId),
    select: contractImplementationTerms,
    enabled,
    staleTime: 0,
  });
}
