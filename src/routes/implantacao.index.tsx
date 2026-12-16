import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  CalendarClock,
  CalendarDays,
  Columns3,
  ChevronRight,
  Building2,
  MapPin,
  UserRound,
  LayoutGrid,
  List,
  Plus,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import {
  AdminActionButton,
  AdminEmptyState,
  AdminStatusBadge,
} from "@/components/admin/AdminPrimitives";
import { listImplementationCoverUrls } from "@/lib/api/implementation-covers";
import { FieldLinkDialog } from "@/components/field/FieldLinkDialog";
import { NewOpportunityDrawer } from "../components/implantacao/NewOpportunityDrawer";
import {
  ErrorRows,
  ListSkeleton,
  PageHeader,
  Panel,
  SearchInput,
  SelectFilter,
} from "../components/data/ListStates";
import { Button } from "../components/ui/button";
import { useAuthSession } from "../lib/auth/session";
import { commercialMeetingsApi } from "../lib/api/commercial-meetings";
import { implementationsListQuery } from "../lib/api/queries";
import { commercialUrgency, formatCommercialDateTime } from "../lib/commercial-meeting-state";
import { opportunityNextAction, opportunityTitle } from "../lib/opportunity-state";
import { formatBrazilianPhone } from "../lib/owner-form-validation";
import { alternateStatuses, mainStatusFlow, statusLabels } from "../lib/implementation-status";
import {
  isPropertyOperating,
  isPropertyImplementing,
  propertyOperationalStatus,
} from "@/lib/property-operation";
import { ModuleTabs } from "@/components/admin/PhaseOnePatterns";
import { canAccessModule } from "@/config/navigation";
import { filterProperties, portfolioSearch, type PortfolioFilter } from "@/lib/property-filters";
import { useIsMobile } from "@/hooks/use-mobile";
import type { CommercialAssignee, CommercialOverviewRow } from "../types/commercial-journey";
import type { ImplementationProject } from "../types/core";
import { supabase } from "@/integrations/supabase/client";
import { readPortfolioPages } from "@/lib/api/portfolio-pages";
import { isSupabaseConfigured } from "@/lib/api/supabase-client";
import { Eye, Pencil } from "lucide-react";
import { loadOpportunityForm } from "../lib/api/opportunity-form";
import { toJourneyStep } from "../lib/opportunity-journey";
import { isDraftOrigin, journeyLabel, proposalStage } from "../lib/journey-states";
import type { CommercialProposalStatus } from "../types/commercial-proposal";

const JOURNEY_NEXT: Record<string, string> = {
  Rascunho: "Continuar cadastro",
  "Proposta em rascunho": "Revisar e publicar proposta",
  "Proposta publicada": "Aguardar aceite da proposta",
  "Proposta aceita": "Ver cadastro do proprietário",
  "Consultando proposta…": "Ver ficha",
  "Proposta indisponível": "Ver ficha",
};
const journeyNextAction = (label: string) => JOURNEY_NEXT[label] ?? null;

/** Mesmo rótulo do cabeçalho e do cadastro: rascunho e proposta reais. */
function useJourneyLabels() {
  const auth = useAuthSession();
  const commercial = canAccessModule(
    "implementation-proposals",
    auth.status === "not_required" ? "super_admin" : auth.profile?.role,
  );
  const q = useQuery({
    queryKey: ["implementations", "journey-states"],
    enabled: commercial && isSupabaseConfigured(),
    queryFn: async () => {
      // Filtra o snapshot na origem sem transferir dados comerciais para a lista.
      return readPortfolioPages((from, to) =>
        supabase
          .from("implementation_projects")
          .select("id, origin, draft_completed_at, proposals(version, status)", { count: "exact" })
          .or("status.eq.draft,snapshot.not.is.null", { referencedTable: "proposals" })
          .order("version", { referencedTable: "proposals", ascending: false })
          .order("id")
          .range(from, to),
      );
    },
    staleTime: 30_000,
  });
  const byId = useMemo(() => new Map(q.data?.map((row) => [row.id, row])), [q.data]);
  return (item: ImplementationProject) => {
    if (isPropertyOperating(item)) return "Em operação";
    if (propertyOperationalStatus(item) === "nao_classificado" && item.status === "ativo")
      return "Sem classificação";
    if (!commercial) return statusLabels[item.status];
    const p = byId.get(item.id);
    const versions = (p?.proposals ?? []).map((r) => ({
      version: r.version,
      status: r.status as CommercialProposalStatus,
    }));
    return journeyLabel({
      status: item.status,
      isDraft: isDraftOrigin(p?.origin, p?.draft_completed_at),
      proposal: proposalStage(
        versions,
        !isSupabaseConfigured() || (q.isSuccess && !p) ? "error" : q.status,
      ),
    });
  };
}

export const Route = createFileRoute("/implantacao/")({
  validateSearch: portfolioSearch,
  head: () => ({
    meta: [
      { title: "Imóveis — Stayo Admin" },
      {
        name: "description",
        content: "Imóveis em operação e em implantação, com acompanhamento cadastral separado.",
      },
      { property: "og:title", content: "Imóveis — Stayo Admin" },
      {
        property: "og:description",
        content: "Imóveis em operação e em implantação, com acompanhamento cadastral separado.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ImplementationsPage,
});

const surface = {
  backgroundColor: "var(--stayo-surface)",
  borderColor: "var(--stayo-border)",
};

type CommercialLoadState = "restricted" | "loading" | "ready" | "error";

function ImplementationsPage() {
  const mobile = useIsMobile();
  const auth = useAuthSession();
  const navigate = Route.useNavigate();
  const { situacao: operation = "todos", modo: view = "lista" } = Route.useSearch();
  const role = auth.status === "not_required" ? "super_admin" : auth.profile?.role;
  const commercial = canAccessModule("implementation-proposals", role);
  const showLinkFilter = canAccessModule("properties", role);
  const [onlyLinked, setOnlyLinked] = useState(false);
  const linked = showLinkFilter && onlyLinked;
  const query = useQuery(implementationsListQuery());
  const data = useMemo(() => query.data?.data ?? [], [query.data]);
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const rows = useMemo(
    () => filterProperties(data, { operation, status, search, linked }),
    [data, operation, status, search, linked],
  );
  const needsAgenda =
    commercial &&
    view !== "cards" &&
    rows.some((item) => !isPropertyOperating(item) && item.status !== "ativo");
  const setView = (modo: "cards" | "lista" | "funil") =>
    void navigate({
      search: (prev) => portfolioSearch({ ...prev, modo }),
      replace: true,
      resetScroll: false,
    });
  const setOperation = (situacao: PortfolioFilter) => {
    setStatus("all");
    void navigate({
      search: (prev) => portfolioSearch({ ...prev, situacao }),
      replace: true,
      resetScroll: false,
    });
  };
  const resetFilters = () => {
    setSearch("");
    setOnlyLinked(false);
    setOperation("todos");
  };

  const commercialQuery = useQuery({
    queryKey: ["commercial", "overview"],
    enabled: needsAgenda && isSupabaseConfigured(),
    queryFn: () => commercialMeetingsApi.listOverview(),
    retry: 1,
  });
  const assigneesQuery = useQuery({
    queryKey: ["commercial", "assignees"],
    enabled:
      commercial &&
      isSupabaseConfigured() &&
      view !== "cards" &&
      data.some((item) => !!item.responsibleUserId),
    queryFn: () => commercialMeetingsApi.listAssignees(),
    retry: 1,
  });
  const commercialByImplementation = useMemo(
    () =>
      new Map((commercialQuery.data ?? []).map((item) => [item.implementationId, item] as const)),
    [commercialQuery.data],
  );
  const assigneeById = useMemo(
    () => new Map((assigneesQuery.data ?? []).map((item) => [item.id, item] as const)),
    [assigneesQuery.data],
  );
  const commercialLoadState: CommercialLoadState = !commercial
    ? "restricted"
    : !isSupabaseConfigured() || (commercialQuery.isError && !commercialQuery.data)
      ? "error"
      : commercialQuery.isPending
        ? "loading"
        : "ready";

  const count = (n: number) => (query.data ? n : "—");
  const unclassified = data.filter((p) => propertyOperationalStatus(p) === "nao_classificado");
  const statusOptions = [
    { value: "all", label: "Todas as etapas" },
    ...[...mainStatusFlow, ...alternateStatuses].map((value) => ({
      value,
      label: statusLabels[value],
    })),
  ];

  return (
    <>
      <PageHeader
        title="Imóveis"
        count={query.isSuccess && rows.length !== data.length ? rows.length : undefined}
      >
        <FieldLinkDialog />
        {commercial && (
          <AdminActionButton type="button" onClick={() => setDrawerOpen(true)}>
            <Plus className="size-4" />
            Nova oportunidade
          </AdminActionButton>
        )}
      </PageHeader>

      {query.isError && query.data && (
        <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          A lista pode estar desatualizada.
          <Button
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            Tentar novamente
          </Button>
        </div>
      )}
      <div className="mb-4 space-y-3 max-sm:[&>.admin-module-tabs:has(:nth-child(4))]:grid! max-sm:[&>.admin-module-tabs]:grid-cols-2">
        <ModuleTabs<PortfolioFilter>
          fit
          value={operation}
          onChange={setOperation}
          options={[
            {
              value: "todos",
              label: (mobile ? "Todas" : "Todas as fichas") + " (" + count(data.length) + ")",
            },
            {
              value: "operacao",
              label:
                (mobile ? "Operação" : "Em operação") +
                " (" +
                count(data.filter(isPropertyOperating).length) +
                ")",
            },
            {
              value: "implantacao",
              label:
                (mobile ? "Implantação" : "Em implantação") +
                " (" +
                count(data.filter(isPropertyImplementing).length) +
                ")",
            },
            ...(unclassified.length || operation === "nao_classificado"
              ? [
                  {
                    value: "nao_classificado" as const,
                    label: "Sem classificação (" + count(unclassified.length) + ")",
                  },
                ]
              : []),
          ]}
        />
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:flex sm:flex-wrap max-sm:[&>select]:order-3 max-sm:[&>select]:min-w-0">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder={mobile ? "Imóvel ou contato" : "Imóvel, contato ou código"}
          />
          <SelectFilter
            label="Filtrar por etapa"
            value={status}
            onChange={setStatus}
            options={statusOptions}
          />
          {showLinkFilter && (
            <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 px-1 text-xs font-medium max-sm:order-4">
              <input
                type="checkbox"
                checked={onlyLinked}
                className="size-4 accent-[var(--admin-primary)]"
                onChange={(event) => setOnlyLinked(event.target.checked)}
              />
              Vinculados ao APP
            </label>
          )}
          <div
            role="group"
            aria-label="Visualização"
            className="ml-auto flex rounded-lg max-sm:order-2 border border-[var(--admin-border)] bg-[var(--admin-surface)] p-0.5"
          >
            {(
              [
                ["lista", "Lista", List],
                ["cards", "Cartões", LayoutGrid],
                ["funil", "Funil", Columns3],
              ] as const
            ).map(([mode, title, Icon]) => (
              <Button
                key={mode}
                type="button"
                variant="ghost"
                aria-label={title}
                aria-pressed={view === mode}
                title={title}
                onClick={() => setView(mode)}
                className="min-w-9 gap-1.5 px-2 text-xs aria-pressed:bg-[var(--admin-primary)] aria-pressed:text-white"
              >
                <Icon className="size-4" />
                <span className="hidden xl:inline">{title}</span>
              </Button>
            ))}
          </div>
        </div>
      </div>
      {((needsAgenda && commercialQuery.isError) ||
        (assigneesQuery.isEnabled && assigneesQuery.isError)) && (
        <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          Não foi possível atualizar a agenda ou os responsáveis.
          <Button
            variant="outline"
            disabled={commercialQuery.isFetching || assigneesQuery.isFetching}
            onClick={() => {
              if (commercialQuery.isError) void commercialQuery.refetch();
              if (assigneesQuery.isError) void assigneesQuery.refetch();
            }}
          >
            Tentar novamente
          </Button>
        </div>
      )}
      {commercial && (
        <NewOpportunityDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
      )}

      {query.isPending ? (
        <Panel>
          <ListSkeleton />
        </Panel>
      ) : query.isError && !query.data ? (
        <Panel>
          <ErrorRows onRetry={() => void query.refetch()} />
        </Panel>
      ) : rows.length === 0 ? (
        <Panel>
          <AdminEmptyState
            icon={Building2}
            title={data.length ? "Nenhum imóvel com esses filtros" : "Nenhum imóvel cadastrado"}
            description={
              data.length
                ? "Confira a busca e a situação selecionada."
                : "Use Nova oportunidade para iniciar uma ficha."
            }
            action={
              data.length ? (
                <Button variant="outline" onClick={resetFilters}>
                  Limpar filtros
                </Button>
              ) : undefined
            }
          />
        </Panel>
      ) : view === "cards" ? (
        <OpportunityCards rows={rows} />
      ) : view === "lista" ? (
        <OpportunityList
          rows={rows}
          currentUserId={auth.profile?.id ?? null}
          commercialByImplementation={commercialByImplementation}
          assigneeById={assigneeById}
          commercialLoadState={commercialLoadState}
        />
      ) : (
        <Pipeline
          rows={rows}
          currentUserId={auth.profile?.id ?? null}
          commercialByImplementation={commercialByImplementation}
          assigneeById={assigneeById}
          commercialLoadState={commercialLoadState}
        />
      )}
    </>
  );
}

function OpportunityCards({ rows }: { rows: ImplementationProject[] }) {
  const labelFor = useJourneyLabels();
  const ids = rows.map((r) => r.id);
  const covers = useQuery({
    queryKey: ["implementations", "covers", ids],
    queryFn: () => listImplementationCoverUrls(ids),
    enabled: isSupabaseConfigured(),
    staleTime: 30 * 60_000,
  });
  return (
    <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {covers.isError && (
        <li role="alert" className="col-span-full text-sm">
          Fotos indisponíveis.{" "}
          <Button variant="link" onClick={() => void covers.refetch()}>
            Tentar novamente
          </Button>
        </li>
      )}
      {rows.map((item, index) => {
        const label = labelFor(item);
        const cover = covers.data?.[item.id];

        const place = [item.condominiumName, item.unit].filter(Boolean).join(" · ");
        return (
          <li
            key={item.id}
            className="group flex animate-fade-in flex-col overflow-hidden rounded-[var(--radius-card)] border transition-shadow duration-200 hover:shadow-lg"
            style={{
              ...surface,
              animationDelay: `${Math.min(index, 8) * 40}ms`,
              animationFillMode: "both",
            }}
          >
            {cover && (
              <img src={cover} loading="lazy" alt="" className="h-36 w-full object-cover" />
            )}
            <div className="flex flex-1 flex-col gap-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--admin-muted)]">{item.code}</span>
                <AdminStatusBadge tone={isPropertyOperating(item) ? "success" : "neutral"}>
                  {label}
                </AdminStatusBadge>
              </div>
              <div className="min-w-0">
                <Link
                  to="/implantacao/$id"
                  params={{ id: item.id }}
                  search={{ secao: "visao" }}
                  className="block font-semibold [overflow-wrap:anywhere] hover:underline"
                >
                  {opportunityTitle(item)}
                </Link>
                {place && (
                  <p className="mt-1 flex items-center gap-1 text-xs text-[var(--admin-muted)]">
                    <MapPin className="size-3.5 shrink-0" />
                    <span className="truncate">{place}</span>
                  </p>
                )}
              </div>
              <p className="flex items-center gap-2 text-sm">
                <UserRound className="size-4 shrink-0 text-[var(--admin-muted)]" />
                <span className="truncate">{item.ownerName || "Contato a completar"}</span>
              </p>
              <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                <RowPrimaryActions item={item} isDraft={label === "Rascunho"} />
                <StaysLink item={item} />
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function OpportunityList({
  rows,
  currentUserId,
  commercialByImplementation,
  assigneeById,
  commercialLoadState,
}: {
  rows: ImplementationProject[];
  currentUserId: string | null;
  commercialByImplementation: Map<string, CommercialOverviewRow>;
  assigneeById: Map<string, CommercialAssignee>;
  commercialLoadState: CommercialLoadState;
}) {
  const labelFor = useJourneyLabels();
  const columns = rows.some((item) => item.corePropertyId)
    ? "md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.95fr)_minmax(0,1.1fr)_4rem] xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.95fr)_minmax(0,1.1fr)_7.75rem]"
    : "md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.95fr)_minmax(0,1.1fr)_1rem]";
  return (
    <Panel>
      <div
        className={
          "hidden items-center gap-4 border-b border-[var(--admin-border)] bg-[var(--admin-surface-subtle)] px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--admin-muted)] md:grid " +
          columns
        }
      >
        <span>Imóvel</span>
        <span>Contato</span>
        <span>Situação</span>
        <span>Acompanhamento</span>
        <span>
          <span className="sr-only">Ações</span>
        </span>
      </div>
      <ul className="divide-y divide-[var(--admin-border)]">
        {rows.map((item) => {
          const label = labelFor(item);
          const operating = isPropertyOperating(item);
          const tone = operating
            ? "success"
            : item.status === "cancelado" || item.status === "nao_convertido"
              ? "danger"
              : "info";
          const place = [item.condominiumName, item.tower, item.unit].filter(Boolean).join(" · ");
          return (
            <li
              key={item.id}
              className={
                "group relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3 transition-colors hover:bg-[var(--admin-surface-subtle)] focus-within:bg-[var(--admin-surface-subtle)] md:gap-4 " +
                columns
              }
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="hidden size-10 shrink-0 place-items-center rounded-xl bg-[var(--admin-info-soft)] text-[var(--admin-primary)] lg:grid">
                  <Building2 aria-hidden className="size-5" />
                </span>
                <div className="min-w-0">
                  <Link
                    to="/implantacao/$id"
                    params={{ id: item.id }}
                    search={{ secao: "visao" }}
                    aria-label={"Ver ficha de " + opportunityTitle(item)}
                    className="text-sm font-semibold text-[var(--admin-primary)] after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-[var(--admin-primary)]"
                  >
                    <span className="block [overflow-wrap:anywhere]">{opportunityTitle(item)}</span>
                  </Link>
                  <p className="mt-0.5 truncate text-xs text-[var(--admin-muted)]" title={place}>
                    {item.code}
                    {place && place !== opportunityTitle(item) ? " · " + place : ""}
                  </p>
                </div>
              </div>
              <div className="min-w-0 text-sm max-md:col-span-2 max-md:row-start-2">
                <p className="truncate">{item.ownerName || "Contato a completar"}</p>
                {item.ownerPhone && (
                  <p className="mt-0.5 text-xs text-[var(--admin-muted)]">
                    {formatBrazilianPhone(item.ownerPhone)}
                  </p>
                )}
              </div>
              <div className="min-w-0 text-xs [overflow-wrap:anywhere]">
                <AdminStatusBadge tone={tone}>{label}</AdminStatusBadge>
                {item.corePropertyId && (
                  <span className="mt-1 block text-[11px] text-[var(--admin-muted)]">
                    Vinculado ao APP
                  </span>
                )}
              </div>
              <div className="min-w-0 text-xs text-[var(--admin-muted)] [overflow-wrap:anywhere] max-md:col-span-2">
                {operating || item.status === "ativo" ? (
                  <span>
                    {item.capacity
                      ? item.capacity + (item.capacity === 1 ? " hóspede" : " hóspedes")
                      : "Capacidade a definir"}
                  </span>
                ) : (
                  <CommercialPriority
                    label={label}
                    item={item}
                    commercial={commercialByImplementation.get(item.id)}
                    loadState={commercialLoadState}
                  />
                )}
                {commercialLoadState !== "restricted" && item.responsibleUserId && (
                  <div className="mt-1 truncate">
                    {responsibleLabel(item, currentUserId, assigneeById)}
                  </div>
                )}
                {label === "Rascunho" && (
                  <div className="relative mt-2">
                    <RowPrimaryActions item={item} isDraft />
                  </div>
                )}
              </div>
              <div className="pointer-events-none relative col-start-2 row-start-1 flex min-h-9 items-center justify-end gap-1 md:col-start-auto md:row-start-auto">
                <StaysLink item={item} />
                <ChevronRight className="size-4 text-[var(--admin-muted)]" aria-hidden />
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

/** Ações explícitas: "Ver ficha" abre o Resumo; "Continuar cadastro" retoma a etapa salva. */
function RowPrimaryActions({ item, isDraft }: { item: ImplementationProject; isDraft: boolean }) {
  const navigate = useNavigate();
  const [resuming, setResuming] = useState(false);
  async function resume() {
    if (resuming) return;
    setResuming(true);
    try {
      const form = await loadOpportunityForm(item.id);
      await navigate({
        to: "/implantacao/$id",
        params: { id: item.id },
        search: { etapa: toJourneyStep(form.draftStep) ?? "contato" },
      });
    } catch {
      toast.error("Não foi possível retomar o cadastro. Tente novamente.");
    } finally {
      setResuming(false);
    }
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Button asChild variant="outline" size="sm" className="min-h-9">
        <Link to="/implantacao/$id" params={{ id: item.id }} search={{ secao: "visao" }}>
          <Eye aria-hidden="true" /> Ver ficha
        </Link>
      </Button>
      {isDraft && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-9 h-auto whitespace-normal px-1"
          disabled={resuming}
          onClick={() => void resume()}
        >
          <Pencil aria-hidden="true" /> {resuming ? "Abrindo…" : "Continuar cadastro"}
        </Button>
      )}
    </div>
  );
}

function StaysLink({ item }: { item: ImplementationProject }) {
  const auth = useAuthSession();
  const role = auth.status === "not_required" ? "super_admin" : auth.profile?.role;
  if (
    !item.corePropertyId ||
    !canAccessModule("properties", role) ||
    !canAccessModule("reservations", role)
  )
    return null;
  return (
    <Button
      variant="outline"
      size="sm"
      asChild
      className="pointer-events-auto relative size-10 px-0 xl:w-auto xl:px-3"
    >
      <Link
        to="/imoveis/$id"
        params={{ id: item.corePropertyId }}
        title="Ver estadias"
        aria-label={"Ver estadias de " + opportunityTitle(item)}
      >
        <CalendarDays aria-hidden />
        <span className="hidden xl:inline">Estadias</span>
      </Link>
    </Button>
  );
}

function Pipeline({
  rows,
  currentUserId,
  commercialByImplementation,
  assigneeById,
  commercialLoadState,
}: {
  rows: ImplementationProject[];
  currentUserId: string | null;
  commercialByImplementation: Map<string, CommercialOverviewRow>;
  assigneeById: Map<string, CommercialAssignee>;
  commercialLoadState: CommercialLoadState;
}) {
  const labelFor = useJourneyLabels();
  const columns = [...mainStatusFlow, ...alternateStatuses].filter((status) =>
    rows.some((item) => item.status === status),
  );
  return (
    <div className="flex gap-3 overflow-x-auto pb-3">
      {columns.map((status) => {
        const items = rows.filter((item) => item.status === status);
        return (
          <section key={status} className="w-72 shrink-0">
            <div className="mb-2 flex items-center justify-between px-1 text-xs">
              <strong style={{ color: "var(--stayo-ink)" }}>{statusLabels[status]}</strong>
              <span style={{ color: "var(--stayo-ink-muted)" }}>{items.length}</span>
            </div>
            <div className="flex flex-col gap-2">
              {items.map((item) => (
                <Link
                  key={item.id}
                  to="/implantacao/$id"
                  params={{ id: item.id }}
                  className="rounded-[var(--radius-card)] border p-3"
                  style={surface}
                >
                  <p
                    className="truncate text-sm font-semibold"
                    style={{ color: "var(--stayo-ink)" }}
                  >
                    {opportunityTitle(item)}
                  </p>
                  <p className="mt-1 truncate text-xs" style={{ color: "var(--stayo-ink-muted)" }}>
                    {item.ownerName ||
                      (item.ownerId ? "Contato a completar" : "Aguardando cadastro")}
                    {item.ownerPhone ? ` · ${formatBrazilianPhone(item.ownerPhone)}` : ""}
                  </p>
                  <div className="mt-3">
                    <CommercialPriority
                      label={labelFor(item)}
                      item={item}
                      commercial={commercialByImplementation.get(item.id)}
                      loadState={commercialLoadState}
                    />
                  </div>
                  <p className="mt-1 text-[11px]" style={{ color: "var(--stayo-ink-muted)" }}>
                    {responsibleLabel(item, currentUserId, assigneeById)}
                  </p>
                </Link>
              ))}
              {items.length === 0 && (
                <div
                  className="rounded-[var(--radius-card)] border border-dashed p-4 text-center text-xs"
                  style={{ borderColor: "var(--stayo-border)", color: "var(--stayo-ink-muted)" }}
                >
                  Vazio
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function CommercialPriority({
  label,
  item,
  commercial,
  loadState,
}: {
  item: ImplementationProject;
  label: string;
  commercial: CommercialOverviewRow | undefined;
  loadState: CommercialLoadState;
}) {
  if (loadState === "restricted" || isPropertyOperating(item))
    return <span className="text-sm text-[var(--stayo-ink-muted)]">Ver ficha</span>;
  if (loadState === "loading") {
    return <span className="text-xs text-[var(--stayo-ink-muted)]">Carregando agenda…</span>;
  }
  if (loadState === "error") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--stayo-warning)]">
        <AlertTriangle className="size-3.5" /> Agenda indisponível
      </span>
    );
  }

  const urgency = commercialUrgency(commercial);
  if (commercial?.nextActionTitle && commercial.nextActionDueAt && commercial.nextActionTimeZone) {
    return (
      <span className="block min-w-0">
        <span
          className="block truncate text-sm font-medium"
          style={{
            color: urgency === "overdue_action" ? "var(--stayo-danger)" : "var(--stayo-forest)",
          }}
        >
          {commercial.nextActionTitle}
        </span>
        <span className="mt-0.5 block text-[11px] text-[var(--stayo-ink-muted)]">
          {urgency === "overdue_action" ? "Vencida · " : "Até "}
          {formatCommercialDateTime(commercial.nextActionDueAt, commercial.nextActionTimeZone)}
          {commercial.nextActionResponsibleName ? ` · ${commercial.nextActionResponsibleName}` : ""}
        </span>
      </span>
    );
  }

  if (commercial?.meetingStartsAt && commercial.meetingTimeZone) {
    return (
      <span className="block min-w-0">
        <span
          className="inline-flex items-center gap-1.5 text-sm font-medium"
          style={{
            color: urgency === "meeting_soon" ? "var(--stayo-warning)" : "var(--stayo-forest)",
          }}
        >
          <CalendarClock className="size-3.5" /> Reunião agendada
        </span>
        <span className="mt-0.5 block text-[11px] text-[var(--stayo-ink-muted)]">
          {formatCommercialDateTime(commercial.meetingStartsAt, commercial.meetingTimeZone)}
          {commercial.meetingResponsibleName ? ` · ${commercial.meetingResponsibleName}` : ""}
        </span>
      </span>
    );
  }

  return (
    <span className="text-sm font-medium" style={{ color: "var(--stayo-forest)" }}>
      {journeyNextAction(label) ?? opportunityNextAction(item)}
    </span>
  );
}

function responsibleLabel(
  item: ImplementationProject,
  currentUserId: string | null,
  assigneeById: Map<string, CommercialAssignee>,
): string {
  if (!item.responsibleUserId) return "A definir";
  if (currentUserId && item.responsibleUserId === currentUserId) return "Você";
  return assigneeById.get(item.responsibleUserId)?.fullName ?? "Responsável definido";
}
