import { localISODate } from "@/lib/local-date";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Clock3, ListChecks, Plus, CircleX } from "lucide-react";
import { useMemo, useState } from "react";

import {
  AdminEmptyState,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/AdminPrimitives";
import { OpTaskDialog } from "@/components/admin/OpTaskDialog";
import { CompactSearch, ModuleTabs, PortfolioMetric } from "@/components/admin/PhaseOnePatterns";
import { Button } from "@/components/ui/button";
import { type BoardTask, opKindLabel, opTasksQuery } from "@/lib/api/op-tasks";
import {
  matchesTaskFilter,
  taskOpen,
  taskCancelled,
  taskDone,
  taskLate,
  type TaskFilter,
} from "@/lib/op-task-state";
import { OperationalIssues } from "./OperationalIssues";

const noRows: BoardTask[] = [];
const isMaintenance = (t: BoardTask) => /manut|reparo|conserto/i.test(`${t.kind} ${t.title}`);
export const kindLabel = (k: string) =>
  (opKindLabel as Record<string, string>)[k] ??
  (k ? k.charAt(0).toUpperCase() + k.slice(1) : "Outro");
const dateLabel = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short" }).format(
        new Date(`${iso.slice(0, 10)}T12:00:00`),
      )
    : "Sem data";

/** O adaptador legado de operações lê o navegador. Apenas op_tasks alimenta o quadro. */
export function useBoardTasks() {
  const query = useQuery(opTasksQuery());
  return { rows: query.data ?? noRows, query };
}

export function TaskBoard({ mode }: { mode: "tarefas" | "manutencao" }) {
  const { rows: all, query } = useBoardTasks();
  const today = localISODate();
  const late = (task: BoardTask) => taskLate(task, today);
  const unavailable = !query.isSuccess || query.isPaused;
  const [status, setStatus] = useState<TaskFilter>("abertas");
  const [kind, setKind] = useState("todos");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<BoardTask | null>(null);
  const [open, setOpen] = useState(false);
  const base = useMemo(
    () => all.filter((t) => mode === "tarefas" || isMaintenance(t)),
    [all, mode],
  );
  const kinds = useMemo(() => [...new Set(base.map((t) => t.kind).filter(Boolean))], [base]);
  const rows = base
    .filter((t) => {
      const term = q.trim().toLowerCase();
      const okStatus = matchesTaskFilter(t, status, today);
      return (
        okStatus &&
        (kind === "todos" || t.kind === kind) &&
        (!term ||
          [t.title, t.propertyName, t.responsibleName].some((v) => v?.toLowerCase().includes(term)))
      );
    })
    .sort((a, b) =>
      `${a.dueDate ?? "9"}${a.scheduledTime ?? ""}`.localeCompare(
        `${b.dueDate ?? "9"}${b.scheduledTime ?? ""}`,
      ),
    );
  const openTask = (t: BoardTask | null) => {
    setEditing(t);
    setOpen(true);
  };

  const body = (t: BoardTask) => (
    <>
      <span className="reservation-date">
        <span>
          <strong>{dateLabel(t.dueDate).split(" ")[0]}</strong>
          {dateLabel(t.dueDate).split(" ").slice(1).join(" ")}
        </span>
      </span>
      <span className="min-w-0">
        <b className="block truncate text-sm">{t.title}</b>
        <small className="block truncate text-[var(--admin-muted)]">
          {t.scheduledTime && (
            <>
              <Clock3 aria-hidden className="mr-1 inline-block size-3" />
              {t.scheduledTime} ·{" "}
            </>
          )}
          {t.propertyName ?? "Sem imóvel"} · {kindLabel(t.kind)}
          {t.responsibleName ? ` · ${t.responsibleName}` : ""}
        </small>
      </span>
      <span className="flex flex-wrap gap-2">
        <AdminStatusBadge tone="neutral">Admin</AdminStatusBadge>
        <AdminStatusBadge
          tone={
            taskCancelled(t) ? "neutral" : taskDone(t) ? "success" : late(t) ? "warning" : "info"
          }
        >
          {taskCancelled(t)
            ? "Cancelada"
            : taskDone(t)
              ? "Concluída"
              : late(t)
                ? "Atrasada"
                : t.status === "em_andamento"
                  ? "Em andamento"
                  : "Em aberto"}
        </AdminStatusBadge>
      </span>
    </>
  );

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Operação"
        title={mode === "tarefas" ? "Tarefas" : "Manutenção"}
        description={
          mode === "tarefas"
            ? "Rotinas de limpeza, vistoria e apoio registradas no Admin."
            : "Chamados e reparos registrados no Admin."
        }
        actions={
          <Button disabled={unavailable} onClick={() => openTask(null)}>
            <Plus className="size-4" />
            Nova tarefa
          </Button>
        }
      />
      <div className="portfolio-metrics">
        <PortfolioMetric
          icon={ListChecks}
          value={unavailable ? "—" : base.filter(taskOpen).length}
          label="Em aberto"
          tone="info"
        />
        <PortfolioMetric
          icon={AlertTriangle}
          value={unavailable ? "—" : base.filter(late).length}
          label="Atrasadas"
          tone="warning"
        />
        <PortfolioMetric
          icon={CheckCircle2}
          value={unavailable ? "—" : base.filter(taskDone).length}
          label="Concluídas"
          tone={unavailable ? "neutral" : "success"}
        />
        <PortfolioMetric
          icon={CircleX}
          value={unavailable ? "—" : base.filter(taskCancelled).length}
          label="Canceladas"
        />
      </div>
      <ModuleTabs
        fit
        value={status}
        onChange={setStatus}
        options={[
          { value: "abertas", label: "Em aberto" },
          { value: "atrasadas", label: "Atrasadas" },
          { value: "concluidas", label: "Concluídas" },
          { value: "canceladas", label: "Canceladas" },
          { value: "todas", label: "Todas" },
        ]}
      />
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,22rem)]">
        {mode === "tarefas" && kinds.length > 0 ? (
          <ModuleTabs
            fit
            value={kind}
            onChange={setKind}
            options={[
              { value: "todos", label: "Todos os tipos" },
              ...kinds.map((k) => ({ value: k, label: kindLabel(k) })),
            ]}
          />
        ) : (
          <span />
        )}
        <CompactSearch
          value={q}
          onChange={setQ}
          placeholder="Buscar tarefa, imóvel ou responsável"
        />
      </div>
      <OperationalIssues sources={{ "Tarefas do Admin": query }} />
      {query.isPending && !query.isPaused ? (
        <div role="status" className="admin-panel p-6 text-sm text-[var(--admin-muted)]">
          Atualizando tarefas…
        </div>
      ) : rows.length === 0 ? (
        unavailable ? null : (
          <div className="admin-panel">
            <AdminEmptyState
              icon={ListChecks}
              title="Nada neste recorte"
              description="Altere os filtros ou crie uma nova tarefa."
            />
          </div>
        )
      ) : (
        <div className="space-y-2">
          {rows.map((t) => (
            <button
              key={t.id}
              type="button"
              disabled={unavailable}
              onClick={() => openTask(t)}
              className="reservation-card w-full text-left"
            >
              {body(t)}
            </button>
          ))}
        </div>
      )}
      <OpTaskDialog open={open} onOpenChange={setOpen} task={editing} defaultDate={today} />
    </div>
  );
}
