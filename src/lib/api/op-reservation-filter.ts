import { CENTRAL_CANCELLED_OR_BLOCKED } from "../payout-statement";

// Filtro do PostgREST sobre text[] NOT NULL. Só a confirmação explícita do APP
// retira a estadia da operação. Nenhum campo financeiro entra nas projeções.
export const inactiveStayFilter = `{${CENTRAL_CANCELLED_OR_BLOCKED}}`;

// Junção à esquerda, filtrada pelo mesmo marcador. Não inferir cancelamento
// por ausência do vínculo, por RLS ou por falta de valores do recebível.
export const inactiveStayJoin = "inactive:payout_reservations(id)";
export function keepRoutine(task: {
  kind?: string;
  status: string;
  payout_reservation_id: string | null;
  inactive: { id: string } | null;
}) {
  return (
    (task.kind !== undefined && task.kind !== "limpeza") ||
    task.status !== "pendente" ||
    !task.payout_reservation_id ||
    task.inactive?.id !== task.payout_reservation_id
  );
}
