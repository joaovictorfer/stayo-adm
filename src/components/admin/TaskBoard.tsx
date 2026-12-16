import { localISODate } from "@/lib/local-date";
import { Clock3, ListChecks, Plus } from "lucide-react";
import { useMemo, useState } from "react";

import {
  AdminEmptyState,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/AdminPrimitives";
import { OpTaskDialog } from "@/components/admin/OpTaskDialog";
import { CompactSearch, ModuleTabs } from "@/components/admin/PhaseOnePatterns";
import { Button } from "@/components/ui/button";
import { opKindLabel, type BoardTask, type OpTaskKind } from "@/lib/api/op-tasks";
import { kindLabel, useBoardTasks } from "@/lib/use-board-tasks";
import {
  matchesTaskFilter,
  taskCancelled,
  taskDone,
  taskLate,
  type TaskFilter,
} from "@/lib/op-task-state";
import { OperationalIssues } from "./OperationalIssues";

const kinds = Object.keys(opKindLabel) as OpTaskKind[];
const statuses: { value: TaskFilter; label: string }[] = [
  { value: "abertas", label: "Em aberto" },
  { value: "atrasadas", label: "Atrasadas" },
  { value: "concluidas", label: "Concluídas" },
  { value: "canceladas", label: "Canceladas" },
  { value: "todas", label: "Todas" },
];
const dayMonth = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short" });
function taskDate(iso: string | null) {
  if (!iso) return "Sem data";
  const [day, ...month] = dayMonth.format(new Date(`${iso.slice(0, 10)}T12:00:00`)).split(" ");
  return (
    <span>
      <strong>{day}</strong>
      {month.join(" ")}
    </span>
  );
}

export function TaskBoard({
  kind,
  onKindChange,
}: {
  kind: OpTaskKind | undefined;
  onKindChange: (value: OpTaskKind | undefined) => void;
}) {
  const { rows: all, query } = useBoardTasks();
  const today = localISODate();
  const late = (task: BoardTask) => taskLate(task, today);
  const unavailable = !query.isSuccess || query.isPaused;
  const [status, setStatus] = useState<TaskFilter>("abertas");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<BoardTask | null>(null);
  const [open, setOpen] = useState(false);
  const displayedKinds = useMemo(() => {
    const present = new Set(all.map((t) => t.kind));
    // Manutenção permanece acessível mesmo antes do primeiro chamado.
    return kinds.filter((k) => k === "manutencao" || k === kind || present.has(k));
  }, [all, kind]);
  const base = useMemo(() => {
    const term = q.trim().toLocaleLowerCase("pt-BR");
    return all.filter((t) => {
      // Preserva os reparos identificados pelo título na antiga tela de manutenção.
      if (
        kind &&
        kind !== t.kind &&
        !(kind === "manutencao" && /manut|reparo|conserto/i.test(t.title))
      )
        return false;
      return (
        !term ||
        [t.title, t.propertyName, t.responsibleName].some((v) =>
          v?.toLocaleLowerCase("pt-BR").includes(term),
        )
      );
    });
  }, [all, kind, q]);
  const rows = base
    .filter((t) => matchesTaskFilter(t, status, today))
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
      <span className="reservation-date">{taskDate(t.dueDate)}</span>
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
        title="Tarefas"
        actions={
          <Button disabled={unavailable} onClick={() => openTask(null)}>
            <Plus className="size-4" />
            {kind === "manutencao" ? "Nova manutenção" : "Nova tarefa"}
          </Button>
        }
      />
      <ModuleTabs
        fit
        value={status}
        onChange={setStatus}
        options={statuses.map(({ value, label }) => ({
          value,
          label,
          ...(unavailable
            ? {}
            : { count: base.filter((t) => matchesTaskFilter(t, value, today)).length }),
        }))}
      />
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tipo de tarefa">
          {[undefined, ...displayedKinds].map((value) => (
            <Button
              key={value ?? "todos"}
              type="button"
              size="sm"
              variant={kind === value ? "default" : "outline"}
              className="rounded-full"
              aria-pressed={kind === value}
              onClick={() => onKindChange(value)}
            >
              {value ? opKindLabel[value] : "Todos os tipos"}
            </Button>
          ))}
        </div>
        <CompactSearch
          value={q}
          onChange={setQ}
          placeholder="Buscar tarefa, imóvel ou responsável"
        />
      </div>
      {kind === "manutencao" && base.some((t) => t.kind !== kind) && (
        <p className="text-xs text-[var(--admin-muted)]">
          Inclui tarefas de outros tipos com manutenção, reparo ou conserto no título.
        </p>
      )}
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
              title="Nenhuma tarefa com estes filtros"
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
      <OpTaskDialog
        open={open}
        onOpenChange={setOpen}
        task={editing}
        defaultDate={today}
        defaultKind={kind ?? "limpeza"}
      />
    </div>
  );
}
