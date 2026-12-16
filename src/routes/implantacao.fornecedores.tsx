import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, Clock3, Handshake } from "lucide-react";
import { useMemo, useState } from "react";

import {
  AdminEmptyState,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/AdminPrimitives";
import { CompactSearch, ModuleTabs, PortfolioMetric } from "@/components/admin/PhaseOnePatterns";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  portfolioProperty,
  supplierCategoriesQuery,
  supplierCategoryLabels,
  supplierEntriesQuery,
  supplierName,
} from "@/lib/api/implementation-portfolio";
import { isSupabaseConfigured } from "@/lib/api/supabase-client";
import { formatBrasiliaDateTime } from "@/lib/local-date";
import { SUPPLIER_ROLE_LABELS, type SupplierRole } from "@/lib/property-suppliers";

export const Route = createFileRoute("/implantacao/fornecedores")({
  head: () => ({
    meta: [
      { title: "Fornecedores — Stayo Admin" },
      {
        name: "description",
        content: "Fornecedores e instalações informados em todas as implantações.",
      },
      { property: "og:title", content: "Fornecedores — Stayo Admin" },
      {
        property: "og:description",
        content: "Fornecedores e instalações informados em todas as implantações.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SuppliersPortfolio,
});

type Tab = "revisar" | "revisados" | "todos";

function SuppliersPortfolio() {
  const connected = isSupabaseConfigured();
  const entries = useQuery({ ...supplierEntriesQuery(), enabled: connected });
  const categories = useQuery({ ...supplierCategoriesQuery(), enabled: connected });
  const [tab, setTab] = useState<Tab>("revisar");
  const [q, setQ] = useState("");
  const label = useMemo(() => supplierCategoryLabels(categories.data ?? []), [categories.data]);
  const all = (entries.data ?? []).map((entry) => ({
    ...entry,
    property: portfolioProperty(entry.implementation_projects),
    category: label(entry),
    company: supplierName(entry),
  }));
  const term = q.trim().toLocaleLowerCase("pt-BR");
  const rows = all.filter((r) => {
    const okTab = tab === "todos" || (tab === "revisar" ? !r.reviewed_at : !!r.reviewed_at);
    return (
      okTab &&
      (!term ||
        [r.category, r.property?.name, r.property?.code, r.company, r.service].some((v) =>
          v?.toLocaleLowerCase("pt-BR").includes(term),
        ))
    );
  });
  const ok = entries.isSuccess;
  const partial = categories.isError || entries.isError;

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Implantação"
        title="Fornecedores"
        description="Histórico de instalações e prestadores por imóvel. Selecione uma resposta para conferir os detalhes."
      />
      <div className="portfolio-metrics">
        <PortfolioMetric
          icon={Handshake}
          value={ok ? all.length : "—"}
          label="Respostas"
          tone="info"
        />
        <PortfolioMetric
          icon={Clock3}
          value={ok ? all.filter((r) => !r.reviewed_at).length : "—"}
          label="Para revisar"
          tone="warning"
        />
        <PortfolioMetric
          icon={CheckCircle2}
          value={ok ? all.filter((r) => r.reviewed_at).length : "—"}
          label="Revisadas"
          tone="success"
        />
      </div>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,22rem)]">
        <ModuleTabs
          fit
          value={tab}
          onChange={setTab}
          options={[
            { value: "revisar", label: "Para revisar" },
            { value: "revisados", label: "Revisados" },
            { value: "todos", label: "Todos" },
          ]}
        />
        <CompactSearch value={q} onChange={setQ} placeholder="Categoria, imóvel ou fornecedor" />
      </div>
      {!connected ? (
        <div className="admin-panel p-4 text-sm" role="status">
          Fornecedores desconectados. A consulta exige conexão com o Admin.
        </div>
      ) : partial ? (
        <div className="admin-panel flex flex-wrap items-center gap-2 p-4 text-sm" role="alert">
          {entries.isError
            ? "Não foi possível atualizar os fornecedores."
            : "Não foi possível atualizar as categorias."}
          <Button
            variant="outline"
            disabled={entries.isFetching || categories.isFetching}
            onClick={() => {
              if (entries.isError) void entries.refetch();
              if (categories.isError) void categories.refetch();
            }}
          >
            Tentar novamente
          </Button>
        </div>
      ) : null}
      {connected && entries.isPending && (
        <div className="admin-panel p-6 text-sm text-[var(--admin-muted)]">
          Atualizando fornecedores…
        </div>
      )}
      {ok && !rows.length && !categories.isPending && (
        <div className="admin-panel">
          <AdminEmptyState
            icon={Handshake}
            title={all.length ? "Nada neste recorte" : "Nenhuma resposta registrada"}
            description={
              all.length
                ? "Altere o filtro ou a busca."
                : "As respostas dos imóveis aparecerão aqui."
            }
          />
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((r) => {
          const property = r.property?.name ?? "Imóvel indisponível";
          const category =
            categories.isPending && r.category === "Categoria indisponível"
              ? "Consultando categoria…"
              : r.category;
          return (
            <Dialog key={r.id}>
              <DialogTrigger className="admin-panel min-w-0 space-y-1 p-4 text-left transition hover:-translate-y-0.5 focus-visible:ring-2">
                <small className="block truncate text-[var(--admin-muted)]">{property}</small>
                <b className="block truncate text-sm">{category}</b>
                <small className="block truncate">{r.company}</small>
                {r.service && <small className="block truncate">{r.service}</small>}
                <AdminStatusBadge tone={r.reviewed_at ? "success" : "warning"}>
                  {r.reviewed_at ? "Revisado" : "Para revisar"}
                </AdminStatusBadge>
              </DialogTrigger>
              <DialogContent className="max-h-[88dvh] max-w-[min(32rem,94vw)] overflow-y-auto [overflow-wrap:anywhere]">
                <DialogHeader>
                  <DialogTitle>{category}</DialogTitle>
                  <DialogDescription>
                    {property}
                    {r.property && " · " + r.property.code}
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-2 text-sm">
                  <p className="font-medium">{r.company}</p>
                  {r.role && Object.hasOwn(SUPPLIER_ROLE_LABELS, r.role) && (
                    <p>{SUPPLIER_ROLE_LABELS[r.role as SupplierRole]}</p>
                  )}
                  {r.service && <p>{r.service}</p>}
                  {r.approx_date && <p>Data aproximada · {r.approx_date}</p>}
                  <p>
                    {r.source === "owner" ? "Informado pelo proprietário" : "Informado pela equipe"}
                  </p>
                  <p>
                    {r.reviewed_at
                      ? "Revisado em " + formatBrasiliaDateTime(r.reviewed_at)
                      : "Para revisar"}
                  </p>
                </div>
                {r.property && (
                  <Link
                    to="/implantacao/$id"
                    params={{ id: r.implementation_id }}
                    search={{ secao: "implantacao" }}
                    className="text-sm font-medium text-[var(--stayo-forest)] underline"
                  >
                    Abrir implantação do imóvel
                  </Link>
                )}
              </DialogContent>
            </Dialog>
          );
        })}
      </div>
    </div>
  );
}
