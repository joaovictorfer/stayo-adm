import { useQuery } from "@tanstack/react-query";
import { useAuthSession } from "@/lib/auth/session";
import { canAccessModule } from "@/config/navigation";
import { Link, Navigate, createFileRoute } from "@tanstack/react-router";
import { Building2, CheckCircle2, CircleDashed, MapPin } from "lucide-react";
import { useState } from "react";

import { PortfolioRead } from "@/components/admin/PortfolioRead";
import { isPropertyImplementing, isPropertyOperating } from "@/lib/property-operation";
import {
  AdminEmptyState,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/AdminPrimitives";
import {
  CompactSearch,
  ModuleTabs,
  PortfolioMetric,
  PropertyVisual,
} from "@/components/admin/PhaseOnePatterns";
import { listImplementationCoverUrls } from "@/lib/api/implementation-covers";
import { OperationalIssues } from "@/components/admin/OperationalIssues";
import { linkedPropertiesQuery, PortfolioAccessError } from "@/lib/api/portfolio";

export const Route = createFileRoute("/imoveis/")({
  head: () => ({
    meta: [
      { title: "Imóveis — Stayo Admin" },
      { name: "description", content: "Carteira visual de imóveis da operação Stayo." },
      { property: "og:title", content: "Imóveis — Stayo Admin" },
      { property: "og:description", content: "Carteira visual de imóveis da operação Stayo." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: PropertiesPage,
});
type Filter = "todos" | "operacao" | "implantacao" | "nao_classificado";
function PropertiesPage() {
  const auth = useAuthSession();
  const role = auth.status === "not_required" ? "super_admin" : auth.profile?.role;
  return canAccessModule("implementation", role) ? (
    <Navigate to="/implantacao" replace />
  ) : (
    <LinkedPortfolio />
  );
}

// Somente leitura. Nunca montar a consulta ampla da ficha para o perfil de consulta.
function LinkedPortfolio() {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("todos");
  const query = useQuery(linkedPropertiesQuery());
  const ids = (query.data ?? []).map((p) => p.implementationId);
  const covers = useQuery({
    queryKey: ["implementations", "covers", ids],
    queryFn: () => listImplementationCoverUrls(ids),
    enabled: ids.length > 0 && !(query.error instanceof PortfolioAccessError),
    staleTime: 30 * 60 * 1000,
    retry: false,
  });
  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Portfólio"
        title="Imóveis"
        description="Fichas do Admin vinculadas ao STAYO APP. A classificação operacional é a registrada no Admin."
      />
      <PortfolioRead query={query} label="Imóveis vinculados">
        {(data) => {
          const term = q.trim().toLocaleLowerCase("pt-BR");
          const rows = data.filter(
            (p) =>
              (filter === "todos" || p.operationalStatus === filter) &&
              [p.name, p.code, p.condominiumName, p.city, p.unit].some((v) =>
                v?.toLocaleLowerCase("pt-BR").includes(term),
              ),
          );
          return (
            <>
              <OperationalIssues sources={{ "Capas dos imóveis": covers }} />
              <div className="portfolio-metrics">
                <PortfolioMetric icon={Building2} value={data.length} label="Vinculados" />
                <PortfolioMetric
                  icon={CheckCircle2}
                  value={data.filter(isPropertyOperating).length}
                  label="Em operação"
                  tone="success"
                />
                <PortfolioMetric
                  icon={CircleDashed}
                  value={data.filter(isPropertyImplementing).length}
                  label="Em implantação"
                />
              </div>
              <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,22rem)]">
                <ModuleTabs
                  fit
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { value: "todos", label: "Todos" },
                    { value: "operacao", label: "Operação" },
                    { value: "implantacao", label: "Implantação" },
                    ...(filter === "nao_classificado" ||
                    data.some((p) => p.operationalStatus === "nao_classificado")
                      ? [{ value: "nao_classificado" as const, label: "Sem classificação" }]
                      : []),
                  ]}
                />
                <CompactSearch
                  value={q}
                  onChange={setQ}
                  placeholder="Imóvel, condomínio ou código"
                />
              </div>
              {rows.length === 0 ? (
                <div className="admin-panel">
                  <AdminEmptyState
                    icon={Building2}
                    title={data.length ? "Nenhum imóvel neste filtro" : "Nenhum vínculo encontrado"}
                    description={
                      data.length
                        ? "Ajuste os filtros ou o termo de busca."
                        : "Esta carteira inclui apenas as fichas com vínculo ao APP."
                    }
                  />
                </div>
              ) : (
                <div className="portfolio-grid">
                  {rows.map((p) => (
                    <Link
                      key={p.id}
                      to="/imoveis/$id"
                      params={{ id: p.id }}
                      className="portfolio-card"
                    >
                      <PropertyVisual
                        label={p.code}
                        image={covers.data?.[p.implementationId] ?? null}
                      />
                      <div className="portfolio-card-body">
                        <h3>{p.name}</h3>
                        <p className="flex items-center gap-1">
                          <MapPin className="size-3" />
                          {p.condominiumName ?? p.city ?? "Local não informado"}
                        </p>
                        <div className="portfolio-card-footer">
                          <span className="truncate text-xs text-[var(--admin-muted)]">
                            {p.capacity
                              ? "Até " + p.capacity + " hóspedes"
                              : "Capacidade a definir"}
                          </span>
                          <AdminStatusBadge tone={isPropertyOperating(p) ? "success" : "neutral"}>
                            {isPropertyOperating(p)
                              ? "Em operação"
                              : isPropertyImplementing(p)
                                ? "Em implantação"
                                : "Sem classificação"}
                          </AdminStatusBadge>
                        </div>
                      </div>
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
