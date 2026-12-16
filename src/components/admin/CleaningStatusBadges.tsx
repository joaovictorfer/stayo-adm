import type { CleaningStatus } from "@/lib/op-cleaning";
import { AdminStatusBadge } from "./AdminPrimitives";

const labels = {
  pronto: { label: "Pronto", tone: "success" },
  sujo: { label: "Sujo", tone: "danger" },
  ocupado: { label: "Ocupado", tone: "info" },
  sem_registro: { label: "Sem registro", tone: "neutral" },
} as const;

export function CleaningStatusBadges({
  status,
  today = false,
}: {
  status: CleaningStatus;
  today?: boolean;
}) {
  const { label, tone } = labels[status.state];
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <AdminStatusBadge tone={tone}>
        {label}
        {today && " · hoje"}
      </AdminStatusBadge>
      {status.occupied && status.state === "sujo" && (
        <AdminStatusBadge tone="info">Ocupado</AdminStatusBadge>
      )}
    </span>
  );
}
