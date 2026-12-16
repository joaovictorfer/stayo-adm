import { createFileRoute } from "@tanstack/react-router";

import { TaskBoard } from "@/components/admin/TaskBoard";
import { opKindLabel, type OpTaskKind } from "@/lib/api/op-tasks";

export const Route = createFileRoute("/operacao/tarefas")({
  validateSearch: (search: Record<string, unknown>): { tipo?: OpTaskKind } => {
    const tipo = search["tipo"];
    return typeof tipo === "string" && Object.hasOwn(opKindLabel, tipo)
      ? { tipo: tipo as OpTaskKind }
      : {};
  },
  head: () => ({
    meta: [
      { title: "Tarefas — Stayo Admin" },
      { name: "description", content: "Tarefas, manutenção e rotinas por imóvel e responsável." },
      { property: "og:title", content: "Tarefas — Stayo Admin" },
      {
        property: "og:description",
        content: "Tarefas, manutenção e rotinas por imóvel e responsável.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TasksPage,
});

function TasksPage() {
  const { tipo } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <TaskBoard
      kind={tipo}
      onKindChange={(kind) => {
        void navigate({ search: kind ? { tipo: kind } : {}, replace: true, resetScroll: false });
      }}
    />
  );
}
