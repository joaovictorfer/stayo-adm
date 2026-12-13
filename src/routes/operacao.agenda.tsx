import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ListChecks,
  LogIn,
  LogOut,
  Plus,
} from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";

import {
  AdminEmptyState,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/AdminPrimitives";
import { ModuleTabs, PortfolioMetric } from "@/components/admin/PhaseOnePatterns";
import { Button } from "@/components/ui/button";
import { SyncUpcomingButton } from "@/components/admin/SyncUpcomingButton";
import { OpTaskDialog } from "@/components/admin/OpTaskDialog";
import { RoutineIndicators } from "@/components/admin/RoutineIndicators";
import { ReservationArrivalSheet } from "@/components/admin/ReservationArrivalSheet";
import { taskOpen, taskDone, taskCancelled } from "@/lib/op-task-state";
import { OperationalIssues } from "@/components/admin/OperationalIssues";
import { kindLabel, useBoardTasks } from "@/components/admin/TaskBoard";
import type { BoardTask } from "@/lib/api/op-tasks";
import { opMovementsQuery } from "@/lib/api/op-movements-api";
import { addDaysISO, localISODate, longDayLabel } from "@/lib/local-date";
import type { Movement } from "@/lib/op-movements";

export const Route = createFileRoute("/operacao/agenda")({
  head: () => ({
    meta: [
      { title: "Agenda operacional — Stayo Admin" },
      {
        name: "description",
        content: "Agenda diária e semanal da operação Stayo, com entradas, saídas e viradas.",
      },
      { property: "og:title", content: "Agenda operacional — Stayo Admin" },
      {
        property: "og:description",
        content: "Agenda diária e semanal da operação Stayo, com entradas, saídas e viradas.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AgendaPage,
});

type View = "dia" | "semana" | "mes" | "imovel";
type Item = { kind: "task"; task: BoardTask } | { kind: "move"; move: Movement };
const rowCls =
  "grid w-full grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1 px-3 py-3 text-left [&>span:last-child]:col-start-2 [&>span:last-child]:justify-self-start";

function AgendaPage() {
  const today = localISODate();
  const { rows, query: routines } = useBoardTasks();
  const [view, setView] = useState<View>("semana");
  const [date, setDate] = useState(today);
  const [editing, setEditing] = useState<BoardTask | null>(null);
  const [open, setOpen] = useState(false);
  const [arrival, setArrival] = useState<Movement | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const monthStart = date.slice(0, 8) + "01";
  const monthEnd = addDaysISO(addDaysISO(monthStart, 32).slice(0, 8) + "01", -1);
  const start = view === "mes" ? monthStart : date;
  const end = view === "semana" ? addDaysISO(date, 6) : view === "mes" ? monthEnd : date;
  const moves = useQuery({ ...opMovementsQuery(start, end), enabled: view !== "imovel" });

  const withMoves = view !== "imovel";
  const tasksReady = routines.isSuccess && !routines.isPaused;
  const movesReady = moves.isSuccess && !moves.isPaused;
  const complete = tasksReady && (!withMoves || movesReady);
  const loading =
    (routines.isPending && !routines.isPaused) || (withMoves && moves.isPending && !moves.isPaused);
  const tasks = useMemo(
    () =>
      view === "imovel"
        ? rows.filter(taskOpen)
        : rows.filter(
            (r) => !!r.dueDate && r.dueDate.slice(0, 10) >= start && r.dueDate.slice(0, 10) <= end,
          ),
    [rows, view, start, end],
  );
  const movements = useMemo(() => (withMoves ? (moves.data ?? []) : []), [moves.data, withMoves]);

  const groups = useMemo(() => {
    const map = new Map<string, Item[]>();
    const add = (k: string, it: Item) => map.set(k, [...(map.get(k) ?? []), it]);
    if (view === "imovel")
      for (const t of tasks) add(t.propertyName ?? "Sem imóvel", { kind: "task", task: t });
    else {
      for (const m of movements) add(m.date, { kind: "move", move: m });
      for (const t of tasks) add(t.dueDate!.slice(0, 10), { kind: "task", task: t });
    }
    if (view === "semana")
      for (let d = start; d <= end; d = addDaysISO(d, 1)) if (!map.has(d)) map.set(d, []);
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [tasks, movements, view, start, end]);

  const pendingCount = tasks.filter(taskOpen).length;
  const hasData = tasks.length > 0 || movements.length > 0;
  const checkouts = movements.filter((m) => m.type === "checkout");
  const critical = checkouts.filter((m) => m.turnover === "mesmo_dia").length;
  const shift = (n: number) =>
    setDate((d) =>
      view === "mes"
        ? addDaysISO(d.slice(0, 8) + "01", n > 0 ? 32 : -1).slice(0, 8) + "01"
        : addDaysISO(d, n),
    );

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Operação"
        title="Agenda operacional"
        description="Serviços, entradas e saídas de hóspedes organizados por dia e imóvel."
        actions={
          <div className="flex flex-wrap gap-2">
            <SyncUpcomingButton />
            <Button
              disabled={!tasksReady}
              onClick={() => {
                setEditing(null);
                setOpen(true);
              }}
            >
              <Plus className="size-4" />
              Nova tarefa
            </Button>
          </div>
        }
      />

      {view !== "imovel" && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-w-0 max-w-full items-center rounded-[var(--admin-radius)] border border-[var(--admin-border)] bg-[var(--admin-surface)]">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Período anterior"
              onClick={() => shift(view === "semana" ? -7 : -1)}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <button
              type="button"
              className="relative min-w-0 sm:min-w-[13rem] px-2 py-2 text-sm font-medium"
              onClick={() => picker.current?.showPicker?.()}
            >
              {view === "mes"
                ? monthLabel(date)
                : view === "semana"
                  ? `${longDayLabel(date).split(",")[1]?.trim()} a ${longDayLabel(end).split(",")[1]?.trim()}`
                  : longDayLabel(date)}
              <input
                ref={picker}
                type="date"
                aria-label="Escolher data"
                value={date}
                onChange={(e) => e.target.value && setDate(e.target.value)}
                className="pointer-events-none absolute inset-0 opacity-0"
                tabIndex={-1}
              />
            </button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Próximo período"
              onClick={() => shift(view === "semana" ? 7 : 1)}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
          {date !== today && (
            <Button variant="outline" size="sm" onClick={() => setDate(today)}>
              Hoje
            </Button>
          )}
        </div>
      )}

      <div className="portfolio-metrics">
        <PortfolioMetric
          icon={ListChecks}
          value={tasksReady ? pendingCount : "—"}
          label="Tarefas pendentes"
          tone={!tasksReady ? "neutral" : pendingCount ? "warning" : "success"}
        />
        {view !== "imovel" && (
          <>
            <PortfolioMetric
              icon={LogOut}
              value={movesReady ? checkouts.length : "—"}
              label="Saídas"
              tone="info"
            />
            <PortfolioMetric
              icon={LogIn}
              value={movesReady ? movements.length - checkouts.length : "—"}
              label="Entradas"
              tone="info"
            />
            <PortfolioMetric
              icon={AlertTriangle}
              value={movesReady ? critical : "—"}
              label="Viradas no mesmo dia"
              tone={!movesReady ? "neutral" : critical ? "warning" : "success"}
            />
          </>
        )}
      </div>

      <ModuleTabs
        fit
        value={view}
        onChange={setView}
        options={[
          { value: "dia", label: "Dia" },
          { value: "semana", label: "Semana" },
          { value: "mes", label: "Mês" },
          { value: "imovel", label: "Pendentes por imóvel" },
        ]}
      />
      <OperationalIssues
        sources={{ "Tarefas do Admin": routines, "Entradas e saídas": withMoves ? moves : null }}
      />
      {loading && (
        <p role="status" className="text-sm text-[var(--admin-muted)]">
          Consultando agenda…
        </p>
      )}
      {!complete && !hasData ? null : view === "mes" ? (
        <MonthGrid
          start={monthStart}
          end={monthEnd}
          today={today}
          tasks={tasks}
          moves={movements}
          tasksReady={tasksReady}
          movesReady={movesReady}
          onPick={(d) => {
            setDate(d);
            setView("dia");
          }}
        />
      ) : groups.length === 0 ? (
        <div className="admin-panel">
          <AdminEmptyState
            icon={CalendarDays}
            title="Nada previsto para este período"
            description={
              view === "dia"
                ? "Sem tarefas, entradas ou saídas neste dia."
                : "Nenhuma tarefa em aberto."
            }
          />
        </div>
      ) : (
        <div
          className={view === "semana" ? "grid gap-3 md:grid-cols-2 xl:grid-cols-3" : "space-y-4"}
        >
          {groups.map(([group, items]) => (
            <section
              key={group}
              className={`overflow-hidden rounded-md border bg-background ${group === today ? "border-primary" : "border-border"}`}
            >
              <header className="flex items-center justify-between gap-2 border-b border-[var(--admin-border)] px-4 py-3">
                <h2 className="font-[var(--stayo-font-display)] text-base">
                  {view === "imovel" ? group : longDayLabel(group)}
                </h2>
                <small className="text-xs text-[var(--admin-muted)]">
                  {complete ? `${items.length} ${items.length === 1 ? "item" : "itens"}` : "—"}
                </small>
              </header>
              <div className="max-h-[460px] overflow-y-auto divide-y divide-[var(--admin-border)]">
                {!items.length && (
                  <p className="p-5 text-xs text-muted-foreground">
                    {complete ? "Nada previsto" : "Dados parciais"}
                  </p>
                )}
                {sortItems(items).map((it) =>
                  it.kind === "move" ? (
                    <MoveRow key={it.move.id} m={it.move} onOpen={() => setArrival(it.move)} />
                  ) : (
                    <TaskRow
                      disabled={!tasksReady}
                      key={it.task.id}
                      task={it.task}
                      showDate={view === "imovel"}
                      onEdit={() => {
                        setEditing(it.task);
                        setOpen(true);
                      }}
                    />
                  ),
                )}
              </div>
            </section>
          ))}
        </div>
      )}

      <p className="text-xs text-[var(--admin-muted)]">
        Entradas e saídas vêm das reservas importadas. As tarefas são registradas no Admin.
      </p>
      <OpTaskDialog open={open} onOpenChange={setOpen} task={editing} defaultDate={date} />
      <ReservationArrivalSheet
        taskStatus={routines.isPaused ? "error" : routines.status}
        movement={arrival}
        onClose={() => setArrival(null)}
        tasks={rows}
        onRoutine={(task) => {
          setArrival(null);
          setEditing(task);
          setOpen(true);
        }}
      />
    </div>
  );
}

const sortKey = (it: Item) =>
  it.kind === "move"
    ? it.move.type === "checkout"
      ? "00"
      : "99"
    : (it.task.scheduledTime ?? "98");
const sortItems = (items: Item[]) =>
  [...items].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));

function MoveRow({ m, onOpen }: { m: Movement; onOpen: () => void }) {
  const out = m.type === "checkout";
  const Icon = out ? LogOut : LogIn;
  return (
    <Button
      variant="ghost"
      onClick={onOpen}
      className={`${rowCls} h-auto whitespace-normal rounded-none`}
    >
      <span
        className={`grid size-9 place-items-center rounded-full ${out ? "bg-[var(--admin-warning-soft)] text-[var(--admin-warning)]" : "bg-[var(--admin-info-soft)] text-[var(--admin-primary)]"}`}
      >
        <Icon className="size-4" aria-hidden />
      </span>
      <span className="min-w-0">
        <b className="block break-words text-sm">
          {out ? "Check-out" : "Check-in"} · {m.property}
        </b>
        <small className="block break-words text-[var(--admin-muted)]">
          {m.guest ?? "Hóspede não informado"}
        </small>
      </span>
      <span>
        {m.turnover === "mesmo_dia" ? (
          <AdminStatusBadge tone="danger">Virada no mesmo dia</AdminStatusBadge>
        ) : m.turnover === "dia_seguinte" ? (
          <AdminStatusBadge tone="warning">Entrada amanhã</AdminStatusBadge>
        ) : (
          <AdminStatusBadge tone="neutral">{out ? "Limpar" : "Receber"}</AdminStatusBadge>
        )}
      </span>
    </Button>
  );
}

function TaskRow({
  task,
  showDate,
  onEdit,
  disabled,
}: {
  task: BoardTask;
  disabled: boolean;
  showDate: boolean;
  onEdit: () => void;
}) {
  const body: ReactNode = (
    <>
      <strong className="text-sm tabular-nums text-[var(--admin-primary)]">
        {showDate
          ? task.dueDate
            ? task.dueDate.slice(8, 10) + "/" + task.dueDate.slice(5, 7)
            : "—"
          : (task.scheduledTime?.slice(0, 5) ?? "—")}
      </strong>
      <span className="min-w-0">
        <b className="block break-words text-sm">{task.title}</b>
        <small className="block break-words text-[var(--admin-muted)]">
          {task.propertyName ?? "Imóvel não informado"}
          {task.responsibleName ? ` · ${task.responsibleName}` : " · Sem profissional"}
        </small>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <RoutineIndicators task={task} />
        <ChevronRight className="hidden size-4 text-[var(--admin-muted)] sm:block" />
      </span>
    </>
  );
  return (
    <Button
      variant="ghost"
      disabled={disabled}
      onClick={onEdit}
      className={`${rowCls} h-auto whitespace-normal rounded-none hover:bg-[var(--admin-surface-subtle)]`}
    >
      {body}
    </Button>
  );
}

const monthLabel = (iso: string) =>
  new Date(`${iso.slice(0, 7)}-15T12:00:00Z`)
    .toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" })
    .replace(/^./, (c) => c.toUpperCase());
const weekDays = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

function MonthGrid({
  start,
  end,
  today,
  tasks,
  moves,
  tasksReady,
  movesReady,
  onPick,
}: {
  tasksReady: boolean;
  movesReady: boolean;
  start: string;
  end: string;
  today: string;
  tasks: BoardTask[];
  moves: Movement[];
  onPick: (d: string) => void;
}) {
  const lead = (new Date(`${start}T12:00:00Z`).getUTCDay() + 6) % 7;
  const days: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = start; d <= end; d = addDaysISO(d, 1)) days.push(d);
  return (
    <div className="admin-panel overflow-hidden">
      <div className="grid grid-cols-7 border-b border-[var(--admin-border)] text-center text-[11px] font-semibold uppercase tracking-wide text-[var(--admin-muted)]">
        {weekDays.map((w) => (
          <span key={w} className="py-2">
            {w}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((d, i) => {
          if (!d)
            return (
              <span
                key={`x${i}`}
                className="min-h-[5.5rem] border-b border-r border-[var(--admin-border)] bg-[var(--admin-surface-subtle)]"
              />
            );
          const dayTasks = tasks.filter((t) => t.dueDate?.slice(0, 10) === d);
          const outs = moves.filter((m) => m.date === d && m.type === "checkout");
          const ins = moves.filter((m) => m.date === d && m.type === "checkin");
          const open = dayTasks.filter(taskOpen);
          const unassigned = open.filter((t) => !t.responsibleName).length;
          return (
            <button
              key={d}
              type="button"
              onClick={() => onPick(d)}
              aria-label={`${longDayLabel(d)}: ${tasksReady ? dayTasks.length + " rotina(s)" : "tarefas indisponíveis"}, ${movesReady ? outs.length + " saída(s), " + ins.length + " entrada(s)" : "movimentações indisponíveis"}`}
              className={`flex min-w-0 min-h-[5.5rem] flex-col gap-1 border-b border-r border-[var(--admin-border)] p-1 sm:p-1.5 text-left align-top hover:bg-[var(--admin-surface-subtle)] ${d === today ? "bg-[var(--admin-info-soft)]" : ""}`}
            >
              <span
                className={`text-xs font-semibold tabular-nums ${d === today ? "text-[var(--admin-primary)]" : ""}`}
              >
                {Number(d.slice(8))}
              </span>
              {dayTasks.slice(0, 2).map((t) => (
                <span
                  key={t.id}
                  className={`truncate rounded px-1 text-[10px] leading-4 ${taskCancelled(t) ? "bg-muted text-muted-foreground line-through" : taskDone(t) ? "bg-[var(--admin-success-soft)] text-[var(--admin-success)]" : !t.responsibleName ? "bg-[var(--admin-warning-soft)] text-[var(--admin-warning)]" : "bg-[var(--admin-info-soft)] text-[var(--admin-primary)]"}`}
                >
                  {t.propertyName ?? kindLabel(t.kind)}
                </span>
              ))}
              {dayTasks.length > 2 && (
                <span className="text-[10px] text-[var(--admin-muted)]">
                  +{dayTasks.length - 2} rotina(s)
                </span>
              )}
              {(outs.length > 0 || ins.length > 0) && (
                <span className="mt-auto flex flex-wrap gap-1.5 text-[10px] text-[var(--admin-muted)]">
                  {outs.length > 0 && (
                    <span className="inline-flex items-center gap-0.5">
                      <LogOut className="size-3" aria-hidden />
                      {outs.length}
                    </span>
                  )}
                  {ins.length > 0 && (
                    <span className="inline-flex items-center gap-0.5">
                      <LogIn className="size-3" aria-hidden />
                      {ins.length}
                    </span>
                  )}
                </span>
              )}
              {unassigned > 0 && <span className="sr-only">{unassigned} sem profissional</span>}
            </button>
          );
        })}
      </div>
      <p className="flex flex-wrap gap-3 border-t border-[var(--admin-border)] px-3 py-2 text-[11px] text-[var(--admin-muted)]">
        <span>Azul: com profissional</span>
        <span>Amarelo: sem profissional</span>
        <span>Verde: concluída</span>
        <span>Riscada: cancelada</span>
        <span className="inline-flex items-center gap-1">
          <LogOut className="size-3" />
          saídas
        </span>
        <span className="inline-flex items-center gap-1">
          <LogIn className="size-3" />
          entradas
        </span>
      </p>
    </div>
  );
}
