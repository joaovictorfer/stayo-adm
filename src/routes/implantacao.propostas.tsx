import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";

import { ErrorRows, ListSkeleton, PageHeader, Panel } from "../components/data/ListStates";
import { AdminStatusBadge } from "../components/admin/AdminPrimitives";
import { proposalsAllQuery } from "../lib/api/queries";
import { proposalStatusLabel } from "../lib/api/implementation-portfolio";
import { isLocalAdminSandbox } from "../lib/api/supabase-client";
import { formatBrasiliaDateTime } from "../lib/local-date";
import { formatBRL } from "../lib/money";

export const Route = createFileRoute("/implantacao/propostas")({
  head: () => ({
    meta: [
      { title: "Propostas — Stayo Admin" },
      { name: "description", content: "Versões de proposta salvas nas implantações Stayo." },
      { property: "og:title", content: "Propostas — Stayo Admin" },
      {
        property: "og:description",
        content: "Versões de proposta salvas nas implantações Stayo.",
      },
    ],
  }),
  component: ProposalsPage,
});

function ProposalsPage() {
  const query = useQuery(proposalsAllQuery());
  const proposals = query.data ?? [];
  const local = isLocalAdminSandbox();

  return (
    <>
      <PageHeader title="Propostas" count={query.data?.length} />
      <p className="mb-4 text-xs" style={{ color: "var(--stayo-ink-muted)" }}>
        {local
          ? "Demonstração local. Apenas propostas deste navegador."
          : "Clique no imóvel para abrir a aba Comercial da ficha."}
      </p>

      <Panel>
        {query.isError && <ErrorRows onRetry={() => void query.refetch()} />}
        {query.isPending ? (
          <ListSkeleton />
        ) : proposals.length === 0 ? (
          query.isSuccess && (
            <div className="px-4 py-16 text-center text-sm text-[var(--stayo-ink-muted)]">
              Nenhuma proposta salva ainda
            </div>
          )
        ) : (
          <ul className="divide-y" style={{ borderColor: "var(--stayo-border)" }}>
            {proposals.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 basis-full text-sm [overflow-wrap:anywhere] sm:flex-1">
                  {p.property ? (
                    <Link
                      to="/implantacao/$id"
                      params={{ id: p.implementationId }}
                      search={{ secao: "proposta" }}
                      className="font-medium text-[var(--stayo-forest)] underline"
                    >
                      {p.property.name}
                      <span className="ml-2 text-xs">{p.property.code}</span>
                    </Link>
                  ) : local ? (
                    "Proposta local"
                  ) : (
                    "Imóvel indisponível"
                  )}
                  <p className="mt-1 text-xs text-[var(--stayo-ink-muted)]">
                    Versão {p.version} · {formatBrasiliaDateTime(p.createdAt)}
                  </p>
                </div>
                <AdminStatusBadge
                  tone={
                    p.status === "accepted"
                      ? "success"
                      : p.status === "published"
                        ? "info"
                        : "neutral"
                  }
                >
                  {proposalStatusLabel(p.status)}
                </AdminStatusBadge>
                <span className="ml-auto text-right text-sm text-[var(--stayo-ink)] sm:min-w-28">
                  {p.total == null ? "Valor não informado" : formatBRL(p.total)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
