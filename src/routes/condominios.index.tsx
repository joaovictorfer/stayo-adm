import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Building2, ChevronRight, Plus } from "lucide-react";
import { useMemo, useState } from "react";

import { AdminEmptyState, AdminStatusBadge } from "@/components/admin/AdminPrimitives";
import { CompactSearch, ModuleTabs } from "@/components/admin/PhaseOnePatterns";
import { NewCondominiumForm } from "@/components/condominios/CondominiumForm";
import { emptyCondominiumForm, normalizeCondominiumText } from "@/lib/condominium-form";
import { ErrorRows, ListSkeleton, PageHeader, Panel } from "@/components/data/ListStates";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  useCondominiumAccess,
  useCondominiumProperties,
} from "@/components/condominios/useCondominiumProperties";
import { adminCondominiumsListQuery } from "@/lib/api/queries";
import type { AdminCondominium } from "@/types/admin";

export const Route = createFileRoute("/condominios/")({
  head: () => ({
    meta: [
      { title: "Condomínios — Stayo Admin" },
      { name: "description", content: "Cadastro mestre de condomínios da operação Stayo." },
      { property: "og:title", content: "Condomínios — Stayo Admin" },
      { property: "og:description", content: "Cadastro mestre de condomínios da operação Stayo." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: CondominiumsPage,
});

function CondominiumsPage() {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"todos" | "completos" | "pendentes">("todos");
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState(emptyCondominiumForm);
  const navigate = useNavigate();
  const { canManage } = useCondominiumAccess();
  const query = useQuery(adminCondominiumsListQuery());
  const properties = useCondominiumProperties();

  const counts = useMemo(() => {
    if (!properties.isSuccess) return null;
    const map = new Map<string, number>();
    for (const item of properties.data) {
      const id = item.condominiumId;
      if (id) map.set(id, (map.get(id) ?? 0) + 1);
    }
    return map;
  }, [properties.isSuccess, properties.data]);

  const propertyCount = (id: string) => {
    if (!counts)
      return properties.isPending && !properties.isPaused
        ? "Contando imóveis…"
        : "Imóveis indisponíveis";
    const n = counts.get(id) ?? 0;
    return n === 1 ? "1 imóvel" : `${n} imóveis`;
  };

  const results = useMemo(() => {
    const term = normalizeCondominiumText(q);
    const digits = term.replace(/\D/g, "");
    return (query.data ?? []).filter(
      (c) =>
        !term ||
        [c.name, c.city, c.neighborhood, c.address].some((v) =>
          normalizeCondominiumText(v).includes(term),
        ) ||
        (!!digits &&
          !/[a-z]/.test(term) &&
          (c.conciergePhone ?? "").replace(/\D/g, "").includes(digits)),
    );
  }, [query.data, q]);
  const complete = results.filter((c) => c.status === "complete").length;
  const rows = results.filter(
    (c) => filter === "todos" || (filter === "completos") === (c.status === "complete"),
  );

  return (
    <>
      <PageHeader title="Condomínios">
        {canManage && (
          <Button disabled={!query.isSuccess} onClick={() => setOpen(true)}>
            <Plus aria-hidden="true" /> Novo condomínio
          </Button>
        )}
      </PageHeader>

      {!canManage && (
        <p className="mb-3 text-sm text-[var(--admin-muted)]">
          A contagem inclui apenas imóveis vinculados ao STAYO APP.
        </p>
      )}
      <div className="mb-4 grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(16rem,22rem)]">
        <ModuleTabs
          fit
          value={filter}
          onChange={setFilter}
          options={[
            { value: "todos", label: "Todos", ...(query.isSuccess && { count: results.length }) },
            { value: "completos", label: "Completos", ...(query.isSuccess && { count: complete }) },
            {
              value: "pendentes",
              label: "Pendentes",
              ...(query.isSuccess && { count: results.length - complete }),
            },
          ]}
        />
        <CompactSearch value={q} onChange={setQ} placeholder="Buscar nome, cidade ou bairro" />
      </div>
      {(properties.isError || properties.isPaused) && query.isSuccess && (
        <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          Não foi possível contar os imóveis vinculados.
          <Button
            variant="link"
            disabled={properties.isFetching}
            onClick={() => void properties.refetch()}
          >
            Tentar novamente
          </Button>
        </div>
      )}
      <Panel>
        {query.isPending ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorRows onRetry={() => void query.refetch()} />
        ) : !query.data.length ? (
          <AdminEmptyState
            icon={Building2}
            title="Nenhum condomínio cadastrado"
            description="Os dados de cada condomínio são compartilhados entre seus imóveis."
          />
        ) : !rows.length ? (
          <div className="px-4 py-8 text-center text-sm text-[var(--admin-muted)]">
            Nenhum condomínio encontrado com estes filtros.
            <Button
              variant="link"
              onClick={() => {
                setQ("");
                setFilter("todos");
              }}
            >
              Limpar filtros
            </Button>
          </div>
        ) : (
          <ul className="divide-y divide-[var(--admin-border)]">
            {rows.map((condo) => (
              <CondoRow key={condo.id} condo={condo} count={propertyCount(condo.id)} />
            ))}
          </ul>
        )}
      </Panel>
      {canManage && (
        <Dialog
          open={open}
          onOpenChange={(value) => {
            if (!saving) setOpen(value);
          }}
        >
          <DialogContent className="max-h-[90dvh] w-[calc(100vw-1.5rem)] max-w-lg overflow-y-auto rounded-xl p-4 sm:p-6">
            <DialogHeader>
              <DialogTitle>Novo condomínio</DialogTitle>
              <DialogDescription>Endereço e cidade podem ser completados depois.</DialogDescription>
            </DialogHeader>
            <NewCondominiumForm
              values={draft}
              onChange={setDraft}
              existing={query.data ?? []}
              saving={saving}
              setSaving={setSaving}
              onCancel={() => setOpen(false)}
              onCreated={(created) => {
                setOpen(false);
                setDraft(emptyCondominiumForm);
                void navigate({ to: "/condominios/$id", params: { id: created.id } });
              }}
            />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function CondoRow({ condo, count }: { condo: AdminCondominium; count: string }) {
  const complete = condo.status === "complete";
  return (
    <li>
      <Link
        to="/condominios/$id"
        params={{ id: condo.id }}
        className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-3 py-3 transition-colors hover:bg-[var(--admin-info-soft)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--admin-info)] sm:px-5 sm:py-4"
      >
        <span className="grid size-9 place-items-center rounded-lg bg-[var(--admin-info-soft)] text-[var(--admin-info)] sm:size-11">
          <Building2 className="size-5" aria-hidden="true" />
        </span>
        <div className="grid min-w-0 gap-1 md:grid-cols-[minmax(0,1fr)_auto] md:items-center md:gap-4">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className="text-sm font-semibold">{condo.name}</p>
            <p className="mt-0.5 text-xs text-[var(--admin-muted)]">
              {[condo.neighborhood, condo.city, condo.state].filter(Boolean).join(" · ") ||
                "Local não informado"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs md:gap-6">
            <span className="font-medium tabular-nums md:w-24">{count}</span>
            <span className="text-[var(--admin-muted)] md:w-20">
              {condo.hasConcierge ? "Com portaria" : "Sem portaria"}
            </span>
            <AdminStatusBadge tone={complete ? "success" : "warning"}>
              {complete ? "Completo" : "Pendente"}
            </AdminStatusBadge>
          </div>
        </div>
        <ChevronRight
          aria-hidden="true"
          className="size-4 text-[var(--admin-muted)] transition-transform group-hover:translate-x-0.5"
        />
      </Link>
    </li>
  );
}
