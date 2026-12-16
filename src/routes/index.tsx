import { useState } from "react";
import { longDayLabel } from "@/lib/local-date";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import {
  ArrowRight,
  CalendarDays,
  CalendarCheck,
  Building2,
  ChevronRight,
  DoorOpen,
  LogOut as DepartureIcon,
  Sparkles,
  Wrench,
} from "lucide-react";

import {
  AdminEmptyState,
  AdminPageHeader,
  AdminSection,
  AdminStatCard,
  AdminStatusBadge,
} from "@/components/admin/AdminPrimitives";
import { listImplementationCoverUrls } from "@/lib/api/implementation-covers";
import { PayoutPropertyPhoto } from "@/components/admin/PayoutPropertyPicker";
import { DashboardPayoutPanel } from "@/components/admin/DashboardPayoutPanel";
import { Button } from "@/components/ui/button";
import { OpTaskDialog } from "@/components/admin/OpTaskDialog";
import { OperationalIssues } from "@/components/admin/OperationalIssues";
import { ReservationArrivalSheet } from "@/components/admin/ReservationArrivalSheet";
import { implementationItemsQuery } from "@/lib/api/queries";
import type { BoardTask } from "@/lib/api/op-tasks";
import { dashboardGreeting } from "@/lib/dashboard";
import { computeProgress, statusLabels } from "@/lib/implementation-status";
import type { Movement } from "@/lib/op-movements";
import { propertyLabel } from "@/lib/property-label";
import { useDashboardSources } from "@/lib/use-dashboard-sources";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Dashboard — Stayo Admin" },
      { name: "description", content: "Agenda do dia, repasses e implantações do Stayo Admin." },
      { property: "og:title", content: "Dashboard — Stayo Admin" },
      {
        property: "og:description",
        content: "Agenda do dia, repasses e implantações do Stayo Admin.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: DashboardPage,
});

function DashboardPage() {
  const {
    connected,
    profile,
    agenda,
    implementation,
    finance,
    today,
    moves,
    tasks,
    portfolio,
    schedule,
  } = useDashboardSources(1);
  const [movement, setMovement] = useState<Movement | null>(null);
  const [routine, setRoutine] = useState<BoardTask | null>(null);

  const projects = implementation
    ? (portfolio.data?.implementing ?? [])
        .filter((item) => item.status !== "cancelado" && item.status !== "nao_convertido")
        .slice(0, 5)
    : [];
  const checklists = useQueries({
    queries: projects.map((item) => implementationItemsQuery(item.id)),
  });
  const payout = finance ? (portfolio.data?.payout ?? []) : [];
  const coverIds = [
    ...new Set([
      ...projects.map((p) => p.id),
      ...payout.map((p) => p.id),
      ...schedule.moves.map((m) => m.implementationId),
    ]),
  ].sort();
  const covers = useQuery({
    queryKey: ["payout", "covers", coverIds],
    enabled: coverIds.length > 0,
    queryFn: () => listImplementationCoverUrls(coverIds),
    staleTime: 30 * 60 * 1000,
  });
  const firstName = profile?.fullName?.trim().split(/\s+/)[0];
  const total = schedule.tasks.length + schedule.moves.length;
  const failed = moves.isError || tasks.isError || moves.isPaused || tasks.isPaused;
  const pending = moves.isPending || tasks.isPending;
  const label = failed
    ? "Agenda parcial"
    : pending
      ? "Consultando agenda…"
      : total === 1
        ? "1 movimentação programada"
        : `${total} movimentações programadas`;
  const movementHint =
    moves.isError || moves.isPaused
      ? "Consulta indisponível"
      : moves.isPending
        ? "Consultando agenda…"
        : null;

  return (
    <div className="admin-dashboard space-y-6">
      <AdminPageHeader
        description={longDayLabel(today)}
        title={firstName ? `${dashboardGreeting()}, ${firstName}` : dashboardGreeting()}
        actions={
          <>
            {agenda && (
              <Button asChild variant="outline">
                <Link to="/operacao">
                  <CalendarDays /> Ver operação
                </Link>
              </Button>
            )}
            {implementation && (
              <Button asChild className="admin-action-button">
                <Link to="/implantacao">
                  <Building2 /> Ver imóveis
                </Link>
              </Button>
            )}
          </>
        }
      />

      {!connected ? (
        <p role="status" className="admin-panel p-4 text-sm">
          Admin desconectado. A agenda e os indicadores estão indisponíveis.
        </p>
      ) : !profile ? (
        <p role="status">Consultando acesso…</p>
      ) : !implementation && !finance && !agenda ? (
        <p className="admin-panel p-4 text-sm">
          Seu perfil não tem acesso aos indicadores deste painel. Use o menu para abrir os módulos
          disponíveis.
        </p>
      ) : (
        <>
          {agenda && (
            <div className="dashboard-metrics grid grid-cols-2 gap-3 xl:grid-cols-4">
              <AdminStatCard
                icon={DoorOpen}
                label="Chegadas"
                value={schedule.arrivals ?? "—"}
                detail={
                  movementHint ??
                  (schedule.arrivals ? "Reservas com entrada hoje" : "Nenhuma chegada prevista")
                }
                tone="info"
              />
              <AdminStatCard
                icon={DepartureIcon}
                label="Saídas"
                value={schedule.departures ?? "—"}
                detail={
                  movementHint ??
                  (schedule.departures ? "Reservas com saída hoje" : "Nenhuma saída prevista")
                }
                tone="danger"
              />
              <AdminStatCard
                icon={Sparkles}
                label="Limpezas"
                value={schedule.cleanings ?? "—"}
                detail={
                  tasks.isError || tasks.isPaused
                    ? "Consulta indisponível"
                    : tasks.isPending
                      ? "Consultando agenda…"
                      : schedule.cleanings
                        ? "Em aberto para hoje"
                        : "Nenhuma limpeza em aberto"
                }
                tone="warning"
              />
              <AdminStatCard
                icon={Building2}
                label="Em operação"
                value={portfolio.data?.operating ?? "—"}
                detail={
                  portfolio.isError || portfolio.isPaused
                    ? "Consulta indisponível"
                    : portfolio.isPending
                      ? "Consultando imóveis…"
                      : "Imóveis em operação"
                }
                tone="success"
              />
            </div>
          )}

          <div className="dashboard-columns grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(330px,0.85fr)_minmax(0,1.35fr)]">
            {(implementation || finance) && (
              <aside
                className={`grid min-w-0 content-start gap-6 max-lg:order-2 ${!agenda ? "col-span-full" : ""}`}
              >
                <OperationalIssues sources={{ "Carteira de imóveis": portfolio }} />
                {portfolio.isPending && !portfolio.isPaused && (
                  <p role="status" className="text-sm">
                    Consultando imóveis…
                  </p>
                )}
                {finance && portfolio.data && (
                  <DashboardPayoutPanel covers={covers.data ?? {}} properties={payout} />
                )}
                {implementation && portfolio.data && (
                  <AdminSection
                    title="Implantação em andamento"
                    className="dashboard-implementations"
                    action={
                      <Button asChild variant="ghost" size="sm">
                        <Link to="/implantacao" search={{ situacao: "implantacao" }}>
                          Todas em implantação <ArrowRight />
                        </Link>
                      </Button>
                    }
                  >
                    <OperationalIssues
                      sources={Object.fromEntries(
                        checklists.map((q, i) => [`Checklist ${projects[i]?.code}`, q]),
                      )}
                    />
                    {projects.length === 0 && portfolio.isSuccess && !portfolio.isPaused ? (
                      <div className="admin-panel">
                        <AdminEmptyState
                          icon={Wrench}
                          title="Nenhuma implantação em andamento"
                          description="Quando uma oportunidade for criada, o acompanhamento aparecerá aqui."
                        />
                      </div>
                    ) : (
                      <div className="dashboard-implementation-list">
                        {projects.map((item, index) => {
                          const checklist = checklists[index];
                          const progress = checklist?.data && computeProgress(checklist.data);
                          const name = propertyLabel(item);
                          return (
                            <Link
                              key={item.id}
                              to="/implantacao/$id"
                              params={{ id: item.id }}
                              className="dashboard-implementation block"
                            >
                              <div className="dashboard-implementation-identity">
                                <PayoutPropertyPhoto url={covers.data?.[item.id]} name={name} />
                                <div className="min-w-0">
                                  <h3 className="text-sm font-semibold text-[var(--admin-text)] [overflow-wrap:anywhere]">
                                    {name}
                                  </h3>
                                  <p className="mt-0.5 truncate text-xs text-[var(--admin-muted)]">
                                    {statusLabels[item.status]}
                                  </p>
                                </div>
                                <ChevronRight className="dashboard-row-arrow size-4 shrink-0" />
                              </div>
                              <div className="dashboard-implementation-progress">
                                {progress && progress.total > 0 ? (
                                  <>
                                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--admin-surface-subtle)]">
                                      <span
                                        className="block h-full rounded-full bg-[var(--admin-primary)]"
                                        style={{ width: `${progress.percent}%` }}
                                      />
                                    </div>
                                    <span className="text-xs font-semibold tabular-nums text-[var(--admin-text)]">
                                      {progress.percent}%
                                    </span>
                                  </>
                                ) : (
                                  <span className="text-xs text-[var(--admin-muted)]">
                                    {checklist?.isPaused || checklist?.isError
                                      ? "Checklist indisponível"
                                      : checklist?.isPending
                                        ? "Consultando checklist…"
                                        : "Sem itens aplicáveis"}
                                  </span>
                                )}
                              </div>
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </AdminSection>
                )}
              </aside>
            )}

            {agenda && (
              <AdminSection
                title="Agenda de hoje"
                description={label}
                className="dashboard-agenda min-w-0 max-lg:order-1"
                action={
                  <Button asChild variant="ghost" size="sm">
                    <Link to="/operacao/agenda">
                      Ver agenda completa <ArrowRight />
                    </Link>
                  </Button>
                }
              >
                <OperationalIssues
                  sources={{ "Entradas e saídas": moves, "Tarefas e limpezas": tasks }}
                />
                <div className="dashboard-agenda-body">
                  <div className="dashboard-agenda-columns" aria-hidden="true">
                    <span>Horário</span>
                    <span>Imóvel / hóspede</span>
                    <span>Movimentação</span>
                    <span />
                  </div>
                  {total === 0 && schedule.complete && !failed ? (
                    <AdminEmptyState
                      icon={CalendarCheck}
                      title="Nenhuma movimentação para hoje"
                      description="Sem entradas ou saídas nas reservas importadas e sem tarefas em aberto para hoje."
                      action={
                        <Button asChild variant="outline" size="sm">
                          <Link to="/operacao/agenda">
                            Abrir agenda <ArrowRight />
                          </Link>
                        </Button>
                      }
                    />
                  ) : (
                    <div>
                      {schedule.tasks.map((task) => (
                        <button
                          key={task.id}
                          type="button"
                          onClick={() => setRoutine(task)}
                          className="dashboard-agenda-row w-full text-left"
                        >
                          <span className="dashboard-agenda-time">{task.scheduledTime || "—"}</span>
                          <span className="dashboard-agenda-property">
                            <span className="dashboard-task-icon">
                              {task.kind === "limpeza" ? (
                                <Sparkles className="size-4" />
                              ) : (
                                <Wrench className="size-4" />
                              )}
                            </span>
                            <span className="min-w-0">
                              <strong className="block text-sm [overflow-wrap:anywhere]">
                                {task.title}
                              </strong>
                              <small className="block text-[var(--admin-muted)] [overflow-wrap:anywhere]">
                                {task.propertyName ?? "Imóvel não informado"}
                              </small>
                            </span>
                          </span>
                          <AdminStatusBadge tone={task.priority === "alta" ? "danger" : "neutral"}>
                            {task.status === "em_andamento" ? "Em andamento" : "Pendente"}
                          </AdminStatusBadge>
                          <ChevronRight className="dashboard-row-arrow size-4" />
                        </button>
                      ))}
                      {schedule.moves.map((entry) => {
                        const isArrival = entry.type === "checkin";
                        return (
                          <button
                            key={entry.id}
                            type="button"
                            onClick={() => setMovement(entry)}
                            className="dashboard-agenda-row w-full text-left"
                          >
                            <span className="dashboard-agenda-time">—</span>
                            <span className="dashboard-agenda-property">
                              <PayoutPropertyPhoto
                                url={covers.data?.[entry.implementationId]}
                                name={entry.property}
                              />
                              <span className="min-w-0">
                                <strong className="block text-sm [overflow-wrap:anywhere]">
                                  {entry.property}
                                </strong>
                                <small className="block truncate text-[var(--admin-muted)]">
                                  {entry.guest ?? "Hóspede a confirmar"}
                                  {entry.channel ? ` · ${entry.channel}` : ""}
                                </small>
                              </span>
                            </span>
                            <AdminStatusBadge tone={isArrival ? "info" : "warning"}>
                              {isArrival ? (
                                <DoorOpen className="size-3.5" />
                              ) : (
                                <DepartureIcon className="size-3.5" />
                              )}
                              {isArrival ? "Chegada" : "Saída"}
                            </AdminStatusBadge>
                            <ChevronRight className="dashboard-row-arrow size-4" />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </AdminSection>
            )}
          </div>
          {agenda && movement && (
            <ReservationArrivalSheet
              movement={movement}
              onClose={() => setMovement(null)}
              tasks={tasks.data ?? []}
              taskStatus={tasks.status}
              onRoutine={(task) => {
                setMovement(null);
                setRoutine(task);
              }}
            />
          )}
          {agenda && routine && (
            <OpTaskDialog
              open
              task={routine}
              defaultDate={today}
              onOpenChange={(open) => {
                if (!open) setRoutine(null);
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
