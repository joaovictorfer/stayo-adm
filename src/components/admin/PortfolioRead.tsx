import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { PortfolioAccessError } from "@/lib/api/portfolio";
import { OperationalIssues } from "./OperationalIssues";
import { Button } from "@/components/ui/button";

export function PortfolioRead<T>({
  query,
  label,
  children,
}: {
  query: UseQueryResult<T>;
  label: string;
  children: (data: T) => ReactNode;
}) {
  if (query.error instanceof PortfolioAccessError)
    return (
      <div role="alert" className="admin-panel flex flex-wrap items-center gap-3 p-4 text-sm">
        Não foi possível confirmar seu acesso. Confira o perfil da sessão.
        <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          Tentar novamente
        </Button>
      </div>
    );
  return (
    <>
      <OperationalIssues sources={{ [label]: query }} />
      {query.data !== undefined ? (
        children(query.data)
      ) : query.isPending && !query.isPaused ? (
        <p role="status" className="admin-panel p-5 text-sm text-muted-foreground">
          Consultando {label.toLowerCase()}…
        </p>
      ) : null}
    </>
  );
}
