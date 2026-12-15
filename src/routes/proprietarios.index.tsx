import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ChevronRight, Inbox, UsersRound } from "lucide-react";
import { useState } from "react";

import {
  AdminEmptyState,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/AdminPrimitives";
import { OwnerPortfolioFilters } from "@/components/admin/OwnerPortfolioFilters";
import { PortfolioRead } from "@/components/admin/PortfolioRead";
import type { OwnerRecord } from "@/types/admin";
import { Button } from "@/components/ui/button";
import { filterOwners, ownerFilters } from "@/lib/owner-portfolio";
import { ownersListQuery } from "@/lib/api/queries";

export const Route = createFileRoute("/proprietarios/")({
  head: () => ({
    meta: [
      { title: "Proprietários — Stayo Admin" },
      { name: "description", content: "Gestão de proprietários e cadastros da STAYO." },
      { property: "og:title", content: "Proprietários — Stayo Admin" },
      { property: "og:description", content: "Gestão de proprietários e cadastros da STAYO." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: OwnersPage,
});
const filters = {
  ...ownerFilters,
  ativos: (o: OwnerRecord) => o.lifecycleStatus === "ativo",
};
type Filter = keyof typeof filters;
const labels: Record<Filter, string> = {
  todos: "Todos",
  ativos: "Ativos",
  andamento: "Em andamento",
  pendencias: "Pendências",
  arquivados: "Arquivados",
};
const status = { ativo: "Ativo", prospect: "Em andamento", inativo: "Arquivado" };

function OwnersPage() {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("todos");
  const query = useQuery(ownersListQuery());
  return (
    <div className="space-y-4">
      <AdminPageHeader
        title="Proprietários"
        actions={
          <Button variant="outline" asChild>
            <Link to="/proprietarios/cadastros">
              <Inbox aria-hidden /> Cadastros enviados
            </Link>
          </Button>
        }
      />
      <PortfolioRead query={query} label="Proprietários">
        {(owners) => {
          const matches = filterOwners(owners, "todos", q);
          const rows = matches.filter(filters[filter]);
          return (
            <>
              <OwnerPortfolioFilters
                filter={filter}
                onFilter={setFilter}
                options={(Object.keys(labels) as Filter[]).map((value) => ({
                  value,
                  label: labels[value],
                  count: matches.filter(filters[value]).length,
                }))}
                search={q}
                onSearch={setQ}
                placeholder="Nome, telefone ou e-mail"
              />
              {rows.length === 0 ? (
                !query.isError && (
                  <div className="admin-panel">
                    <AdminEmptyState
                      icon={UsersRound}
                      title={
                        owners.length
                          ? "Nenhum proprietário encontrado"
                          : "Nenhum proprietário cadastrado"
                      }
                      description={
                        owners.length
                          ? "Altere a busca ou o filtro selecionado."
                          : "A carteira ainda está vazia."
                      }
                    />
                  </div>
                )
              ) : (
                <div className="admin-panel divide-y divide-[var(--admin-border)]">
                  {rows.map((o) => (
                    <Link
                      key={o.id}
                      to="/proprietarios/$id"
                      params={{ id: o.id }}
                      className="flex items-center gap-3 px-3 py-3 transition-colors hover:bg-[var(--admin-surface-subtle)] sm:px-4"
                    >
                      <span
                        aria-hidden
                        className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--admin-info-soft)] text-xs font-semibold text-[var(--admin-primary)]"
                      >
                        {o.name
                          .trim()
                          .split(/\s+/)
                          .slice(0, 2)
                          .map((part) => part[0])
                          .join("")
                          .toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1">
                        <b className="block text-sm [overflow-wrap:anywhere]">{o.name}</b>
                        <small className="block truncate text-[var(--admin-muted)]">
                          {o.phone ?? o.email ?? "Contato não informado"}
                        </small>
                      </span>
                      <AdminStatusBadge
                        tone={
                          o.lifecycleStatus === "ativo"
                            ? "success"
                            : o.lifecycleStatus === "inativo"
                              ? "neutral"
                              : "warning"
                        }
                      >
                        {status[o.lifecycleStatus]}
                      </AdminStatusBadge>
                      <ChevronRight
                        aria-hidden
                        className="hidden size-4 text-[var(--admin-muted)] sm:block"
                      />
                    </Link>
                  ))}
                </div>
              )}
            </>
          );
        }}
      </PortfolioRead>
    </div>
  );
}
