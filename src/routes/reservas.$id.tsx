import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { CentralStatementPanel } from "@/components/admin/CentralStatementPanel";
import { PortfolioRead } from "@/components/admin/PortfolioRead";
import { Field, NotFoundPanel, PageHeader } from "@/components/data/ListStates";
import { Button } from "@/components/ui/button";
import { canAccessModule } from "@/config/navigation";
import { operationalStayQuery, type OperationalStay } from "@/lib/api/portfolio";
import { useAuthSession } from "@/lib/auth/session";
import { formatBrasiliaDateTime, formatCalendarDate } from "@/lib/local-date";
import { webStatus } from "@/lib/op-reservation-status";
import { readOperationalReservation } from "@/lib/stayo-central/operational-reservation.functions";

export const Route = createFileRoute("/reservas/$id")({
  head: () => ({
    meta: [
      { title: "Detalhe da reserva — Stayo Admin" },
      { name: "description", content: "Dados de uma reserva da operação Stayo." },
      { property: "og:title", content: "Detalhe da reserva — Stayo Admin" },
      { property: "og:description", content: "Dados de uma reserva da operação Stayo." },
    ],
  }),
  component: ReservationDetailPage,
});

function ReservationDetailPage() {
  const { id } = Route.useParams();
  const query = useQuery(operationalStayQuery(id));
  const { profile } = useAuthSession();
  return (
    <>
      <PageHeader title="Reserva">
        <Link to="/reservas" className="admin-inline-link">
          Voltar para reservas
        </Link>
      </PageHeader>
      <PortfolioRead query={query} label="Reserva da agenda">
        {(stay) =>
          !stay ? (
            <NotFoundPanel message="Reserva indisponível nesta agenda." />
          ) : (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Código da reserva" value={stay.code} />
                <Field
                  label="Imóvel"
                  value={
                    stay.propertyId && canAccessModule("properties", profile?.role) ? (
                      <Link
                        to="/imoveis/$id"
                        className="admin-inline-link"
                        params={{ id: stay.propertyId }}
                      >
                        {stay.propertyName ?? "Ver imóvel"}
                      </Link>
                    ) : (
                      stay.propertyName
                    )
                  }
                />
                <Field label="Entrada prevista" value={formatCalendarDate(stay.checkin)} />
                <Field label="Saída prevista" value={formatCalendarDate(stay.checkout)} />
                <Field label="Canal" value={stay.channel} />
                <Field
                  label="Atualização no Admin"
                  value={formatBrasiliaDateTime(stay.updatedAt)}
                />
              </div>
              {stay.centralId && stay.propertyId ? (
                <ReservationFromApp key={stay.id + stay.centralId + stay.propertyId} stay={stay} />
              ) : (
                <p className="admin-panel p-4 text-sm">
                  Falta o vínculo da reserva ou do imóvel com o APP para consultar a situação e o
                  web check-in.
                </p>
              )}
              {canAccessModule("operations-agenda", profile?.role) && (
                <Link to="/operacao/agenda" className="admin-inline-link">
                  Ver rotinas na agenda
                </Link>
              )}
            </div>
          )
        }
      </PortfolioRead>
    </>
  );
}

const appStatus = new Map([
  ["confirmed", "Confirmada"],
  ["cancelled", "Cancelada"],
  ["pending", "Pendente"],
  ["checked_in", "Entrada registrada"],
  ["checked_out", "Saída registrada"],
  ["completed", "Concluída"],
]);

function ReservationFromApp({ stay }: { stay: OperationalStay }) {
  const { profile } = useAuthSession();
  const [statement, setStatement] = useState(false);
  const details = useQuery({
    queryKey: ["operational-reservation", stay.id, stay.centralId, stay.propertyId],
    queryFn: () => readOperationalReservation({ data: { id: stay.id } }),
    retry: false,
    gcTime: 0,
  });
  const allowed = profile?.role === "super_admin" || profile?.role === "admin";
  return (
    <section className="space-y-3">
      <h2 className="font-semibold">Reserva no STAYO APP</h2>
      <PortfolioRead query={details} label="Detalhes da reserva no APP">
        {(r) =>
          r ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label="Situação no APP"
                  value={appStatus.get(r.status ?? "") ?? "Não informada"}
                />
                <Field label="Web check-in" value={webStatus(r.webCheckin)} />
                <Field label="Adultos" value={r.adults} />
                <Field label="Crianças" value={r.children} />
                <Field label="Bebês" value={r.infants} />
                <Field label="Noites" value={r.nights} />
              </div>
              {allowed &&
                stay.centralId &&
                details.isSuccess &&
                (statement ? (
                  <CentralStatementPanel reservationId={stay.centralId} />
                ) : (
                  <Button variant="outline" onClick={() => setStatement(true)}>
                    Ver demonstrativo da reserva
                  </Button>
                ))}
            </>
          ) : (
            <p className="text-sm">Vínculo com o APP indisponível.</p>
          )
        }
      </PortfolioRead>
    </section>
  );
}
