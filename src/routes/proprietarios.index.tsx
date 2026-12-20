import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { CalendarDays, ChevronRight, Inbox, UsersRound, ArrowLeft, CopyCheck } from "lucide-react";
import { useState } from "react";

import {
  AdminEmptyState,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/AdminPrimitives";
import { OwnerPortfolioFilters } from "@/components/admin/OwnerPortfolioFilters";
import { NewOwnerDialog } from "@/components/admin/NewOwnerDialog";
import { PortfolioRead } from "@/components/admin/PortfolioRead";
import type { OwnerRecord } from "@/types/admin";
import { Button } from "@/components/ui/button";
import { CompactSearch } from "@/components/admin/PhaseOnePatterns";
import { formatBrasiliaDateTime } from "@/lib/local-date";
import { filterOwners, ownerFilters, possibleDuplicateOwners } from "@/lib/owner-portfolio";
import { ownersListQuery } from "@/lib/api/queries";
import { useAuthSession } from "@/lib/auth/session";
import { ownerPortalCode } from "@/lib/owner-portal-code";

export const Route = createFileRoute("/proprietarios/")({
  validateSearch: (input: Record<string, unknown>): { revisar?: "duplicados" } =>
    input["revisar"] === "duplicados" ? { revisar: "duplicados" } : {},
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
  const auth = useAuthSession();
  const reviewing = Route.useSearch().revisar === "duplicados";
  const navigate = Route.useNavigate();
  const [q, setQuery] = useState("");
  const setQ = (raw: string) => setQuery(raw.split("#", 1)[0] ?? "");
  const [filter, setFilter] = useState<Filter>("todos");
  const query = useQuery(ownersListQuery());
  const ids = query.data?.map((owner) => owner.id) ?? [];
  const codes = useQuery({
    queryKey: ["owner-portal-codes", ids],
    enabled: ids.length > 0,
    staleTime: Infinity,
    queryFn: async () => {
      const result = new Map<string, string>();
      await Promise.all(
        ids.map(async (id) => {
          try {
            result.set(id, await ownerPortalCode(id));
          } catch {
            // Uma ficha sem UUID não impede o acesso às demais.
          }
        }),
      );
      return result;
    },
  }).data;
  return (
    <div className="space-y-4">
      <AdminPageHeader
        title="Proprietários"
        actions={
          <>
            <Button variant="outline" asChild>
              <Link to="/proprietarios/cadastros">
                <Inbox aria-hidden /> Cadastros enviados
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link to="/proprietarios/portal">
                <CalendarDays aria-hidden /> Portal do proprietário
                {auth.status === "not_required" || auth.profile?.role === "commercial"
                  ? " · Prévia"
                  : ""}
              </Link>
            </Button>
            <NewOwnerDialog owners={query.data ?? []} disabled={!query.isSuccess} />
          </>
        }
      />
      <PortfolioRead query={query} label="Proprietários">
        {(owners) => {
          const term = q
            .trim()
            .toUpperCase()
            .replace(/^.*\/PORTAL\//, "")
            .replace(/[ -]/g, "");
          const byContact = new Set(filterOwners(owners, "todos", q));
          const matches = owners.filter(
            (o) => byContact.has(o) || (term.length >= 4 && codes?.get(o.id)?.includes(term)),
          );
          const rows = matches.filter(filters[filter]);
          const groups = possibleDuplicateOwners(owners);
          const count = groups.reduce((sum, group) => sum + group.length, 0);
          if (reviewing) {
            const ids = new Set(matches.map((o) => o.id));
            const shown = groups.filter((group) => group.some((o) => ids.has(o.id)));
            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Button asChild variant="outline">
                    <Link to="/proprietarios" search={{}}>
                      <ArrowLeft aria-hidden /> Voltar à lista
                    </Link>
                  </Button>
                  <CompactSearch value={q} onChange={setQ} placeholder="Nome, telefone ou e-mail" />
                </div>
                <p className="text-sm text-[var(--admin-muted)]">
                  Estes cadastros têm o mesmo nome e telefone. Confira os imóveis de cada pessoa
                  antes de concluir que são duplicados.
                </p>
                {shown.map((group, i) => (
                  <section
                    className="admin-panel divide-y divide-[var(--admin-border)]"
                    key={group[0]!.id}
                  >
                    <h2 className="px-4 py-2 text-xs font-semibold text-[var(--admin-muted)]">
                      Grupo {i + 1} · {group.length} cadastros
                    </h2>
                    {group.map((owner) => (
                      <OwnerRow key={owner.id} o={owner} code={codes?.get(owner.id)} reviewing />
                    ))}
                  </section>
                ))}
                {shown.length === 0 && !query.isError && (
                  <p role="status" className="admin-panel p-4 text-sm">
                    {groups.length
                      ? "Nenhum grupo corresponde à busca."
                      : "Nenhuma coincidência de nome e telefone."}
                  </p>
                )}
              </>
            );
          }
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
                placeholder="Nome, telefone, e-mail ou código"
              />
              {count > 0 && !q.trim() && filter === "todos" && (
                <div className="flex flex-wrap items-center justify-between gap-x-3 rounded-xl bg-[var(--admin-info-soft)] px-3 py-1.5 text-sm text-[var(--admin-primary)]">
                  <span className="flex items-center gap-2">
                    <CopyCheck className="size-4 shrink-0" aria-hidden />
                    {count} cadastros com nome e telefone repetidos
                  </span>
                  <Button
                    variant="link"
                    className="px-0"
                    onClick={() => void navigate({ search: { revisar: "duplicados" } })}
                  >
                    Revisar possíveis duplicados
                  </Button>
                </div>
              )}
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
                    <OwnerRow key={o.id} o={o} code={codes?.get(o.id)} />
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

function OwnerRow({
  o,
  code,
  reviewing = false,
}: {
  o: OwnerRecord;
  code: string | undefined;
  reviewing?: boolean;
}) {
  return (
    <Link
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
        {code && (
          <small
            className="block font-mono text-xs tracking-wide text-[var(--admin-muted)]"
            aria-label={"Código do portal " + code}
          >
            {code}
          </small>
        )}
        {reviewing && (
          <small className="mt-1 block text-xs text-[var(--admin-muted)]">
            Cadastro · {formatBrasiliaDateTime(o.createdAt)}
          </small>
        )}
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
      <ChevronRight aria-hidden className="hidden size-4 text-[var(--admin-muted)] sm:block" />
    </Link>
  );
}
