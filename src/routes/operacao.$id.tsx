import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";

import {
  DetailSkeleton,
  ErrorRows,
  Field,
  NotFoundPanel,
  PageHeader,
} from "../components/data/ListStates";
import { LinkedField } from "../components/patterns/LinkedField";
import { OpTaskDialog } from "@/components/admin/OpTaskDialog";
import { Button } from "@/components/ui/button";
import { kindLabel } from "@/components/admin/TaskBoard";
import { RoutineIndicators } from "@/components/admin/RoutineIndicators";
import { opTasksQuery } from "@/lib/api/op-tasks";
import { formatBrasiliaDateTime, formatCalendarDate, localISODate } from "@/lib/local-date";
import type { OperationTaskAssignment } from "../types/core";

const surface = {
  backgroundColor: "var(--stayo-surface)",
  borderColor: "var(--stayo-border)",
};

function formatMoney(value: number | null) {
  if (value === null) return "—";
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}

export const Route = createFileRoute("/operacao/$id")({
  head: () => ({
    meta: [
      { title: "Pendência operacional — Stayo Admin" },
      { name: "description", content: "Detalhe de uma pendência operacional Stayo." },
      { property: "og:title", content: "Pendência operacional — Stayo Admin" },
      { property: "og:description", content: "Detalhe de uma pendência operacional Stayo." },
    ],
  }),
  component: OperationTaskDetailPage,
});

function OperationTaskDetailPage() {
  const { id } = Route.useParams();
  const [editing, setEditing] = useState(false);
  const query = useQuery(opTasksQuery());
  const task = query.data?.find((row) => row.id === id);
  return (
    <>
      <PageHeader title={task?.title ?? "Pendência"}>
        <Link
          to="/operacao"
          className="text-sm underline"
          style={{ color: "var(--stayo-ink-muted)" }}
        >
          Voltar para operação
        </Link>
      </PageHeader>

      {query.isPending ? (
        <DetailSkeleton />
      ) : query.isError ? (
        <ErrorRows onRetry={() => void query.refetch()} />
      ) : !task ? (
        <NotFoundPanel message="Pendência não encontrada" />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Título" value={task.title} />
          <Field label="Tipo" value={kindLabel(task.kind)} />
          <Field
            label="Imóvel"
            value={
              task.propertyId ? (
                <LinkedField
                  to="/implantacao/$id"
                  id={task.propertyId}
                  label={task.propertyName || "Ver ficha"}
                />
              ) : (
                task.propertyName
              )
            }
          />
          <Field
            label="Reserva"
            value={
              task.reservationId ? (
                <LinkedField
                  to="/reservas/$id"
                  id={task.reservationId}
                  label={task.reservationCode || "Ver reserva"}
                />
              ) : null
            }
          />
          <Field label="Prazo" value={formatCalendarDate(task.dueDate)} />
          <Field label="Responsável" value={task.responsibleName ?? "Sem profissional"} />
          <Field label="Situação" value={<RoutineIndicators task={task} />} />
          <Field label="Criada em" value={formatBrasiliaDateTime(task.createdAt)} />
          <Field label="Atualizada em" value={formatBrasiliaDateTime(task.updatedAt)} />
          <div className="sm:col-span-2">
            <Button disabled={query.isPaused} onClick={() => setEditing(true)}>
              Abrir rotina
            </Button>
          </div>
          <div className="sm:col-span-2">
            <PlanningPanel totalAmount={task.totalAmount} assignments={task.assignments} />
          </div>
        </div>
      )}
      {task && (
        <OpTaskDialog
          key={id}
          task={task}
          open={editing}
          onOpenChange={setEditing}
          defaultDate={localISODate()}
        />
      )}
    </>
  );
}

function PlanningPanel({
  totalAmount,
  assignments,
}: {
  totalAmount: number | null;
  assignments: OperationTaskAssignment[];
}) {
  return (
    <div className="rounded-[var(--radius-card)] border p-4" style={surface}>
      <h2
        className="mb-3 text-sm"
        style={{ fontFamily: "var(--stayo-font-display)", color: "var(--stayo-ink)" }}
      >
        Planejamento da rotina
      </h2>
      <p className="text-xs uppercase tracking-wide" style={{ color: "var(--stayo-ink-muted)" }}>
        Valor total
      </p>
      <p
        className="mt-1 text-2xl"
        style={{ fontFamily: "var(--stayo-font-display)", color: "var(--stayo-ink)" }}
      >
        {formatMoney(totalAmount)}
      </p>

      {assignments.length === 0 ? (
        <p className="mt-4 text-sm" style={{ color: "var(--stayo-ink-muted)" }}>
          Nenhum rateio de equipe registrado.
        </p>
      ) : (
        <ul className="mt-4 divide-y" style={{ borderColor: "var(--stayo-border)" }}>
          {assignments.map((a) => (
            <li
              key={a.providerId}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm"
            >
              <Link to="/operacao/equipe" className="underline">
                {a.providerName || "Ver equipe"}
              </Link>
              {a.lead && (
                <span
                  className="rounded-full px-2 py-0.5 text-[11px]"
                  style={{
                    backgroundColor: "var(--stayo-gold-soft)",
                    color: "var(--stayo-warning)",
                  }}
                >
                  Líder
                </span>
              )}
              <span className="ml-auto" style={{ color: "var(--stayo-ink-muted)" }}>
                {a.share}% · {formatMoney(a.amount)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
