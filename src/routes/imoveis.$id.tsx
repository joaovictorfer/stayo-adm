import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Field, NotFoundPanel, PageHeader, Panel } from "@/components/data/ListStates";
import { PortfolioRead } from "@/components/admin/PortfolioRead";
import { GuideCalendar } from "@/components/admin/GuideCalendar";
import { canAccessModule } from "@/config/navigation";
import { useAuthSession } from "@/lib/auth/session";
import { linkedPropertiesQuery, operationalStaysQuery } from "@/lib/api/portfolio";
import { statusLabels } from "@/lib/implementation-status";
import { formatBrasiliaDateTime, formatCalendarDate } from "@/lib/local-date";

export const Route = createFileRoute("/imoveis/$id")({
  head: () => ({
    meta: [
      { title: "Detalhe do imóvel — Stayo Admin" },
      { name: "description", content: "Dados do imóvel vinculado ao STAYO APP." },
      { property: "og:title", content: "Detalhe do imóvel — Stayo Admin" },
      { property: "og:description", content: "Dados do imóvel vinculado ao STAYO APP." },
    ],
  }),
  component: PropertyDetailPage,
});

function PropertyDetailPage() {
  const { id } = Route.useParams();
  const query = useQuery(linkedPropertiesQuery());
  const { profile } = useAuthSession();

  return (
    <>
      <PageHeader title="Imóvel">
        <Link to="/imoveis" className="admin-inline-link">
          Voltar para imóveis
        </Link>
      </PageHeader>
      <PortfolioRead query={query} label="Imóveis vinculados">
        {(data) => {
          const property = data.find((p) => p.id === id);
          if (!property)
            return (
              <NotFoundPanel message="Este imóvel não está entre os vínculos disponíveis no Admin." />
            );
          return (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">{property.name}</h2>
                {canAccessModule("implementation", profile?.role) && (
                  <Link
                    className="admin-inline-link"
                    to="/implantacao/$id"
                    params={{ id: property.implementationId }}
                    search={{ secao: "historico" }}
                  >
                    Abrir histórico da ficha
                  </Link>
                )}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Ficha do Admin" value={property.code} />
                <Field label="Etapa cadastral" value={statusLabels[property.status]} />
                <Field label="Condomínio" value={property.condominiumName} />
                <Field label="Unidade" value={property.unit} />
                <Field label="Cidade" value={property.city} />
                <Field label="Capacidade" value={property.capacity} />
                <Field
                  label="Atualização da ficha"
                  value={formatBrasiliaDateTime(property.updatedAt)}
                />
                <Field
                  label="Classificação no Admin"
                  value={
                    property.operationalStatus === "operacao"
                      ? "Em operação"
                      : property.operationalStatus === "implantacao"
                        ? "Em implantação"
                        : "Sem classificação"
                  }
                />
              </div>
              {profile?.active && (profile.role === "admin" || profile.role === "super_admin") && (
                <GuideCalendar
                  key={`${profile.id}:${property.implementationId}:${property.id}:${property.updatedAt}`}
                  implementationId={property.implementationId}
                  expectedPropertyId={property.id}
                />
              )}
              {canAccessModule("reservations", profile?.role) && (
                <PropertyStays
                  implementationId={property.implementationId}
                  propertyId={property.id}
                />
              )}
            </div>
          );
        }}
      </PortfolioRead>
    </>
  );
}

function PropertyStays({
  implementationId,
  propertyId,
}: {
  implementationId: string;
  propertyId: string;
}) {
  const query = useQuery(operationalStaysQuery(implementationId));
  return (
    <Panel>
      <h2 className="p-4 font-semibold">Estadias da agenda</h2>
      <PortfolioRead query={query} label="Estadias do imóvel">
        {(stays) => {
          if (
            stays.some(
              (s) => s.implementationId !== implementationId || s.propertyId !== propertyId,
            )
          )
            return (
              <p role="alert" className="p-4 text-sm">
                Confira o vínculo da ficha antes de consultar as reservas.
              </p>
            );
          if (!stays.length)
            return (
              <p className="p-4 text-sm text-muted-foreground">
                Nenhuma estadia registrada nesta ficha.
              </p>
            );
          return (
            <ul className="divide-y">
              {stays.map((stay) => (
                <li key={stay.id}>
                  <Link
                    className="flex flex-wrap justify-between gap-2 px-4 py-3 text-sm hover:bg-muted"
                    to="/reservas/$id"
                    params={{ id: stay.id }}
                  >
                    <span>{stay.code ?? "Ver reserva"}</span>
                    <span>
                      {formatCalendarDate(stay.checkin)} → {formatCalendarDate(stay.checkout)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          );
        }}
      </PortfolioRead>
    </Panel>
  );
}
