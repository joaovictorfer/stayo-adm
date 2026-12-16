import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, ChevronRight, Inbox } from "lucide-react";
import { useState } from "react";

import {
  AdminEmptyState,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/AdminPrimitives";
import { OwnerPortfolioFilters } from "@/components/admin/OwnerPortfolioFilters";
import { PortfolioRead } from "@/components/admin/PortfolioRead";
import { Button } from "@/components/ui/button";
import {
  ownerRegistrationStatusQuery,
  registrationState,
} from "@/lib/api/owner-registration-status";
import { formatBrasiliaDate } from "@/lib/local-date";
import { propertyLabel } from "@/lib/property-label";

export const Route = createFileRoute("/proprietarios/cadastros")({
  head: () => ({
    meta: [
      { title: "Cadastros enviados — Stayo Admin" },
      {
        name: "description",
        content: "Acompanhamento seguro dos cadastros enviados por proprietários.",
      },
      { property: "og:title", content: "Cadastros enviados — Stayo Admin" },
      {
        property: "og:description",
        content: "Acompanhamento seguro dos cadastros enviados por proprietários.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: OwnerSubmissionsPage,
});

const statuses = {
  aguardando: { label: "Aguardando", tone: "warning" },
  preenchimento: { label: "Em preenchimento", tone: "info" },
  recebidos: { label: "Recebido", tone: "success" },
  encerrados: { label: "Encerrado", tone: "neutral" },
} as const;
type Filter = keyof typeof statuses | "todos" | "vinculados";
const labels: Record<Filter, string> = {
  todos: "Todos",
  aguardando: "Aguardando",
  preenchimento: "Em preenchimento",
  recebidos: "Recebidos",
  encerrados: "Encerrados",
  vinculados: "Vinculados",
};

function OwnerSubmissionsPage() {
  const [filter, setFilter] = useState<Filter>("todos");
  const [q, setQ] = useState("");
  const query = useQuery(ownerRegistrationStatusQuery());
  return (
    <div className="space-y-4">
      <AdminPageHeader
        title="Cadastros enviados"
        description="Abra o cadastro para revisar os dados na ficha do imóvel."
        actions={
          <Button asChild variant="outline">
            <Link to="/proprietarios">
              <ArrowLeft aria-hidden /> Proprietários
            </Link>
          </Button>
        }
      />
      <PortfolioRead query={query} label="Cadastros enviados">
        {(items) => {
          const term = q.trim().toLocaleLowerCase("pt-BR");
          const matches = items.filter(
            (item) =>
              !term ||
              [item.code, item.ownerName, item.nickname, item.condominiumName, item.unit].some(
                (v) => v?.toLocaleLowerCase("pt-BR").includes(term),
              ),
          );
          const filtered = (value: Filter) =>
            matches.filter(
              (item) =>
                value === "todos" ||
                (value === "vinculados" ? item.linked : registrationState(item) === value),
            );
          const rows = filtered(filter);
          return (
            <>
              <OwnerPortfolioFilters
                filter={filter}
                onFilter={setFilter}
                options={(Object.keys(labels) as Filter[]).map((value) => ({
                  value,
                  label: labels[value],
                  count: filtered(value).length,
                }))}
                search={q}
                onSearch={setQ}
                placeholder="Proprietário, imóvel ou código"
              />
              {rows.length === 0 ? (
                !query.isError && (
                  <div className="admin-panel">
                    <AdminEmptyState
                      icon={Inbox}
                      title={
                        items.length ? "Nenhum cadastro encontrado" : "Nenhuma ficha cadastrada"
                      }
                      description={
                        items.length
                          ? "Altere a busca ou o filtro selecionado."
                          : "Os cadastros aparecerão aqui quando houver imóveis."
                      }
                    />
                  </div>
                )
              ) : (
                <div className="admin-panel divide-y divide-[var(--admin-border)]">
                  {rows.map((item) => {
                    const state = statuses[registrationState(item)];
                    const name = propertyLabel({
                      nickname: item.nickname,
                      condominium_name: item.condominiumName,
                      unit: item.unit,
                    });
                    return (
                      <Link
                        key={item.id}
                        to="/implantacao/$id"
                        params={{ id: item.id }}
                        search={{ secao: "proprietario" }}
                        className="flex items-center gap-3 px-3 py-3 transition-colors hover:bg-[var(--admin-surface-subtle)] sm:px-4"
                      >
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                          <b className="block text-sm">
                            {item.ownerName ||
                              (item.linked ? "Nome indisponível" : "Sem proprietário vinculado")}
                          </b>
                          <small className="block text-[var(--admin-muted)]">
                            {item.code} · {name}
                            {item.submittedAt &&
                              " · Recebido em " + formatBrasiliaDate(item.submittedAt)}
                          </small>
                        </span>
                        <AdminStatusBadge tone={state.tone}>{state.label}</AdminStatusBadge>
                        <ChevronRight
                          aria-hidden
                          className="hidden size-4 text-[var(--admin-muted)] sm:block"
                        />
                      </Link>
                    );
                  })}
                </div>
              )}
            </>
          );
        }}
      </PortfolioRead>
    </div>
  );
}
