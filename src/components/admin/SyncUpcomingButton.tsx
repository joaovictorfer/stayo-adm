import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";

import { Button } from "@/components/ui/button";
import { useAuthSession } from "@/lib/auth/session";
import { localISODate } from "@/lib/local-date";
import { syncUpcomingReservations } from "@/lib/stayo-central/sync.functions";

const affectedQueries = [
  "op-cleaning",
  "op-tasks",
  "op-movements",
  "op-costs",
  "operational-reservation",
  "reservation-preparation",
  "payout",
  "payout-annual",
  "payout-consolidated",
];

function syncWarning(result: Awaited<ReturnType<typeof syncUpcomingReservations>>) {
  if (result.failedProperties > 0) {
    return `A atualização falhou em ${result.failedProperties} imóvel(is). Confira a agenda no Guia e tente novamente.`;
  }
  if (result.failed > 0) {
    return `Atualização parcial com ${result.failed} falha(s). Confira a agenda e os repasses antes de prosseguir.`;
  }
  if (result.kept || result.preserved || result.legacy || result.issues.length) {
    return "Atualização com pendências. Revise as reservas e os repasses.";
  }
  if (result.properties === 0) return "Nenhum imóvel em operação vinculado ao Guia.";
  return null;
}

/** Abrir a operação só consulta dados. A sincronização manual sempre exige uma ação. */
export function SyncUpcomingButton() {
  const { status, profile } = useAuthSession();
  const qc = useQueryClient();
  const sync = useServerFn(syncUpcomingReservations);
  const run = useMutation({
    mutationFn: () => sync({ data: { today: localISODate(), months: 3 } }),
    onSuccess: (result) => {
      if (syncWarning(result)) return;
      const parts = [`${result.imported} nova(s)`, `${result.updated} atualizada(s)`];
      if (result.removed) parts.push(`${result.removed} removida(s)`);
      toast.success(`Reservas de ${result.properties} imóvel(is) • ${parts.join(", ")}.`);
    },
    // Uma resposta parcial ou uma falha de rede pode ocorrer depois de gravações válidas.
    onSettled: () =>
      Promise.all(affectedQueries.map((key) => qc.invalidateQueries({ queryKey: [key] }))),
  });

  if (
    status !== "authenticated" ||
    !profile?.active ||
    !["super_admin", "admin", "finance"].includes(profile.role)
  ) {
    return null;
  }

  const warning = run.isError
    ? "Não foi possível confirmar a atualização. Confira a agenda no Guia e tente novamente."
    : run.data
      ? syncWarning(run.data)
      : null;

  return (
    <div className="grid max-w-full gap-1">
      <Button type="button" variant="outline" disabled={run.isPending} onClick={() => run.mutate()}>
        <RefreshCw className={`size-4 ${run.isPending ? "animate-spin" : ""}`} />
        {run.isPending ? "Buscando reservas…" : "Puxar próximas reservas"}
      </Button>
      {warning && (
        <p role="status" className="max-w-72 text-xs text-destructive">
          {warning}
        </p>
      )}
    </div>
  );
}
