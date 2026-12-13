import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, Boxes, CheckCircle2, PackageSearch } from "lucide-react";
import { useMemo, useState } from "react";

import {
  AdminEmptyState,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/AdminPrimitives";
import { CompactSearch, ModuleTabs, PortfolioMetric } from "@/components/admin/PhaseOnePatterns";
import { supabase } from "@/integrations/supabase/client";
import { implementationsListQuery } from "@/lib/api/queries";
import { deriveInventoryState } from "@/lib/inventory";
import { opportunityTitle } from "@/lib/opportunity-state";

export const Route = createFileRoute("/implantacao/inventario")({
  head: () => ({
    meta: [
      { title: "Inventário e estoque — Stayo Admin" },
      {
        name: "description",
        content: "Visão consolidada do inventário das implantações e do estoque operacional.",
      },
      { property: "og:title", content: "Inventário e estoque — Stayo Admin" },
      {
        property: "og:description",
        content: "Visão consolidada do inventário das implantações e do estoque operacional.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: InventoryPortfolio,
});

type Tab = "faltando" | "bloqueadores" | "completos" | "estoque";

function InventoryPortfolio() {
  const impls = useQuery(implementationsListQuery());
  // Somente colunas de leitura; dados de pagamento (Pix/favorecido) ficam de fora.
  const items = useQuery({
    queryKey: ["portfolio_supply_items"],
    queryFn: async () => {
      const page = (start: number) =>
        supabase
          .from("implementation_supply_items")
          .select(
            "id, implementation_id, name, size, room, module, required_qty, existing_qty, blocks_readiness, status",
            { count: "exact" },
          )
          .order("implementation_id")
          .order("id")
          .range(start, start + 499);
      const { data, error, count } = await page(0);
      if (error) throw error;
      if (count === null) throw new Error("Inventário incompleto.");
      while (data.length < count) {
        const next = await page(data.length);
        if (next.error) throw next.error;
        if (next.count !== count || !next.data.length)
          throw new Error("O inventário mudou durante a leitura.");
        data.push(...next.data);
      }
      if (new Set(data.map((item) => item.id)).size !== count)
        throw new Error("Inventário incompleto.");
      return data;
    },
  });
  const [tab, setTab] = useState<Tab>("faltando");
  const [q, setQ] = useState("");
  const names = useMemo(
    () =>
      new Map((impls.data?.data ?? []).map((p) => [p.id, opportunityTitle(p)] as [string, string])),
    [impls.data],
  );
  const all = (items.data ?? []).map((i) => ({
    ...i,
    ...deriveInventoryState(i),
    place: names.get(i.implementation_id) ?? "Implantação",
  }));
  const rows = all.filter((i) => {
    const term = q.trim().toLowerCase();
    const okTab =
      tab === "faltando" ? !i.resolved : tab === "bloqueadores" ? i.blocker : i.resolved;
    return (
      okTab && (!term || [i.name, i.place, i.room].some((v) => v?.toLowerCase().includes(term)))
    );
  });
  const ok = items.isSuccess && impls.isSuccess;

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Implantação"
        title="Inventário e estoque"
        description="Faltas de enxoval e pendências manuais. Edição na ficha de cada implantação."
      />
      <div className="portfolio-metrics">
        <PortfolioMetric
          icon={Boxes}
          value={ok ? all.length : "—"}
          label="Itens registrados"
          tone="info"
        />
        <PortfolioMetric
          icon={AlertTriangle}
          value={ok ? all.filter((i) => !i.resolved).length : "—"}
          label="Com falta"
          tone="warning"
        />
        <PortfolioMetric
          icon={CheckCircle2}
          value={ok ? all.filter((i) => i.resolved).length : "—"}
          label="Resolvidos"
          tone="success"
        />
      </div>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,22rem)]">
        <ModuleTabs
          value={tab}
          onChange={setTab}
          options={[
            { value: "faltando", label: "Faltando" },
            { value: "bloqueadores", label: "Bloqueiam entrega" },
            { value: "completos", label: "Resolvidos" },
            { value: "estoque", label: "Estoque operacional" },
          ]}
        />
        {tab !== "estoque" ? (
          <CompactSearch value={q} onChange={setQ} placeholder="Buscar item, imóvel ou ambiente" />
        ) : (
          <span />
        )}
      </div>
      {tab === "estoque" ? (
        <div className="admin-panel">
          <AdminEmptyState
            icon={PackageSearch}
            title="Estoque operacional vem do STAYO APP"
            description="Amenities, enxoval em giro e reposição aparecem aqui após a integração com o Core. Nenhum saldo é exibido até lá."
          />
        </div>
      ) : items.isPending || impls.isPending ? (
        <div className="admin-panel p-6 text-sm text-[var(--admin-muted)]">
          Atualizando inventário…
        </div>
      ) : items.isError || impls.isError ? (
        <div className="admin-panel">
          <AdminEmptyState
            title="Inventário indisponível"
            description="Não foi possível ler todos os itens e imóveis."
            action={
              <button
                type="button"
                className="underline"
                onClick={() => {
                  if (items.isError) void items.refetch();
                  if (impls.isError) void impls.refetch();
                }}
              >
                Tentar de novo
              </button>
            }
          />
        </div>
      ) : rows.length === 0 ? (
        <div className="admin-panel">
          <AdminEmptyState
            icon={Boxes}
            title="Nada neste recorte"
            description="Altere o filtro ou a busca."
          />
        </div>
      ) : (
        <div className="space-y-2">
          {rows.map((i) => (
            <Link
              key={i.id}
              to="/implantacao/$id"
              params={{ id: i.implementation_id }}
              search={{ secao: "implantacao" }}
              className="reservation-card"
            >
              <span className="reservation-date">
                <span>
                  <strong>{i.missingQty || "✓"}</strong>
                  {i.missingQty ? "faltam" : ""}
                </span>
              </span>
              <span className="min-w-0">
                <b className="block truncate text-sm">
                  {i.name}
                  {i.size ? ` · ${i.size}` : ""}
                </b>
                <small className="block truncate text-[var(--admin-muted)]">
                  {i.place}
                  {i.room ? ` · ${i.room}` : ""}
                  {i.origin === "inventory"
                    ? ` · ${i.existing_qty} de ${i.required_qty}`
                    : " · Manual"}
                </small>
              </span>
              <span className="flex flex-wrap gap-2">
                {i.blocker ? (
                  <AdminStatusBadge tone="warning">Bloqueia entrega</AdminStatusBadge>
                ) : (
                  <AdminStatusBadge tone={!i.resolved ? "info" : "success"}>
                    {!i.resolved
                      ? "Pendente"
                      : i.status === "nao_aplicavel"
                        ? "Dispensado"
                        : "Resolvido"}
                  </AdminStatusBadge>
                )}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
