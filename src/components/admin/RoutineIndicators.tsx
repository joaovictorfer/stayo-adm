import { AlertTriangle, Flag, UsersRound } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { AdminStatusBadge } from "./AdminPrimitives";
import { opTasksQuery, type BoardTask } from "@/lib/api/op-tasks";
import { taskDone, taskLate, taskCancelled } from "@/lib/op-task-state";
import { localISODate } from "@/lib/local-date";

export function RoutineIndicators({
  task,
  priority = task.priority,
}: {
  task: BoardTask;
  priority?: string | null;
}) {
  const finished = taskDone(task);
  const status = taskCancelled(task)
    ? "Cancelada"
    : finished
      ? "Concluída"
      : task.status === "em_andamento"
        ? "Em andamento"
        : task.responsibleName
          ? "Atribuída"
          : "Pendente";
  const late = taskLate(task, localISODate());
  return (
    <span className="flex flex-wrap items-center gap-1.5" aria-label="Indicadores da rotina">
      <AdminStatusBadge
        tone={
          taskCancelled(task)
            ? "neutral"
            : finished
              ? "success"
              : status === "Pendente"
                ? "neutral"
                : "info"
        }
      >
        <span className="mr-1 inline-block size-1.5 rounded-full bg-current" />
        {status}
      </AdminStatusBadge>
      <AdminStatusBadge
        tone={priority === "alta" ? "warning" : priority === "baixa" ? "neutral" : "info"}
      >
        <Flag className="mr-1 inline size-3" />
        Prioridade: {priority === "alta" ? "Alta" : priority === "baixa" ? "Baixa" : "Média"}
      </AdminStatusBadge>
      {late && (
        <AdminStatusBadge tone="danger">
          <AlertTriangle className="mr-1 inline size-3" />
          Atrasada
        </AdminStatusBadge>
      )}
    </span>
  );
}

export function RoutineSheetIndicators({ task, priority }: { task: BoardTask; priority: string }) {
  const data = useQuery(opTasksQuery());
  const current = data.data?.find((t) => t.id === task.id) ?? task;
  return (
    <div className="space-y-2">
      <RoutineIndicators task={current} priority={priority} />
      {current.responsibleName && (
        <p className="flex items-center gap-1.5 text-xs">
          <UsersRound className="size-3.5 shrink-0" />
          {current.responsibleName}
        </p>
      )}
    </div>
  );
}
