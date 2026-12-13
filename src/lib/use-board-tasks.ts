import { useQuery } from "@tanstack/react-query";
import { type BoardTask, opKindLabel, opTasksQuery } from "./api/op-tasks";

const noRows: BoardTask[] = [];
const labels: Readonly<Record<string, string>> = opKindLabel;
export const kindLabel = (k: string) =>
  labels[k] ?? (k ? k.charAt(0).toUpperCase() + k.slice(1) : "Outro");

/** O adaptador legado de operações lê o navegador. Apenas op_tasks alimenta o quadro. */
export function useBoardTasks() {
  const query = useQuery(opTasksQuery());
  return { rows: query.data ?? noRows, query };
}
