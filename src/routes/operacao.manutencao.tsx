import { createFileRoute, redirect } from "@tanstack/react-router";

// Os favoritos antigos levam ao mesmo quadro, com o filtro já aplicado.
export const Route = createFileRoute("/operacao/manutencao")({
  beforeLoad: () => {
    throw redirect({ to: "/operacao/tarefas", search: { tipo: "manutencao" }, replace: true });
  },
});
