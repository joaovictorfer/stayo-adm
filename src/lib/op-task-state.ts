import { isOpenCleaning } from "./op-cleaning";

// O banco de rotinas tem quatro estados. Uma rotina encerrada pode ter sido
// concluída ou cancelada, mas somente a primeira conta como serviço executado.
type Task = { status: string; dueDate?: string | null };
export const taskOpen = isOpenCleaning;
export const taskDone = (task: Task) => task.status === "concluida";
export const taskCancelled = (task: Task) => task.status === "cancelada";

export function taskLate(task: Task, today: string) {
  return taskOpen(task) && !!task.dueDate && task.dueDate.slice(0, 10) < today;
}

export type TaskFilter = "abertas" | "atrasadas" | "concluidas" | "canceladas" | "todas";

export function matchesTaskFilter(task: Task, filter: TaskFilter, today: string) {
  switch (filter) {
    case "abertas":
      return taskOpen(task);
    case "atrasadas":
      return taskLate(task, today);
    case "concluidas":
      return taskDone(task);
    case "canceladas":
      return taskCancelled(task);
    case "todas":
      return true;
  }
}
