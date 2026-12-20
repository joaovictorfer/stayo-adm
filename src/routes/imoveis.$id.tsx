import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import {
  ArrowLeft,
  Building2,
  ChevronDown,
  ChevronRight,
  History,
  MapPin,
  Users,
} from "lucide-react";
import { NotFoundPanel, Panel } from "@/components/data/ListStates";
import { AdminStatusBadge } from "@/components/admin/AdminPrimitives";
import { PortfolioRead } from "@/components/admin/PortfolioRead";
import { GuideCalendar } from "@/components/admin/GuideCalendar";
import { PropertyPortalShortcut } from "@/components/admin/PropertyPortalShortcut";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { canAccessModule } from "@/config/navigation";
import { useAuthSession } from "@/lib/auth/session";
import {
  inPeriod,
  linkedPropertiesQuery,
  operationalStaysQuery,
  type OperationalStay,
} from "@/lib/api/portfolio";
import { statusLabels } from "@/lib/implementation-status";
import { formatBrasiliaDateTime, formatCalendarDate, localISODate } from "@/lib/local-date";
import { isPropertyImplementing, isPropertyOperating } from "@/lib/property-operation";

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
  const canCheckGuide =
    profile?.active && (profile.role === "admin" || profile.role === "super_admin");

  return (
    <div className="flex min-w-0 flex-col gap-3 text-sm text-[var(--admin-text)] [overflow-wrap:anywhere]">
      <Link
        to="/imoveis"
        aria-label="Voltar para imóveis"
        className="inline-flex min-h-9 w-fit items-center gap-2 text-[var(--admin-muted)] hover:text-[var(--admin-primary)]"
      >
        <ArrowLeft size={15} aria-hidden /> Imóveis
      </Link>
      <PortfolioRead query={query} label="Imóveis vinculados">
        {(data) => {
          const property = data.find((p) => p.id === id);
          if (!property)
            return (
              <NotFoundPanel message="Este imóvel não está entre os vínculos disponíveis no Admin." />
            );
          return (
            <div key={property.id} className="flex min-w-0 flex-col gap-4">
              <header className="rounded-xl border border-[var(--admin-border)] bg-white p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
                    <span className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--admin-success-soft)] text-[var(--admin-success)]">
                      <Building2 size={21} aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <h1 className="font-[Outfit] text-xl font-semibold tracking-tight text-[var(--admin-primary)] sm:text-2xl">
                          {property.name}
                        </h1>
                        <AdminStatusBadge
                          tone={isPropertyOperating(property) ? "success" : "neutral"}
                        >
                          <span className="sr-only">Classificação no Admin </span>
                          {isPropertyOperating(property)
                            ? "Em operação"
                            : isPropertyImplementing(property)
                              ? "Em implantação"
                              : "Sem classificação"}
                        </AdminStatusBadge>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[var(--admin-muted)]">
                        {property.code !== property.name && (
                          <span>
                            <span className="sr-only">Ficha do Admin </span>
                            {property.code}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1">
                          <MapPin size={14} className="shrink-0" aria-hidden />
                          {property.city || "Cidade não informada"}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Users size={14} className="shrink-0" aria-hidden />
                          {property.capacity
                            ? `Até ${property.capacity} ${property.capacity === 1 ? "hóspede" : "hóspedes"}`
                            : "Capacidade a definir"}
                        </span>
                      </div>
                    </div>
                  </div>
                  {canCheckGuide && (
                    <PropertyPortalShortcut
                      key={property.implementationId}
                      implementationId={property.implementationId}
                      expectedPropertyId={property.id}
                    />
                  )}
                </div>
                <details className="group mt-4 border-t border-[var(--admin-border)]">
                  <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 pt-3 text-sm font-medium text-[var(--admin-primary)]">
                    Dados da ficha
                    <ChevronDown size={16} className="group-open:rotate-180" aria-hidden />
                  </summary>
                  <dl className="grid grid-cols-2 gap-4 pt-3 lg:grid-cols-4">
                    {[
                      ["Condomínio", property.condominiumName],
                      ["Unidade", property.unit],
                      ["Etapa cadastral", statusLabels[property.status]],
                      ["Atualização da ficha", formatBrasiliaDateTime(property.updatedAt)],
                    ].map(([label, value]) => (
                      <div key={label} className="min-w-0">
                        <dt className="text-xs text-[var(--admin-muted)]">{label}</dt>
                        <dd className="mt-1 text-sm [overflow-wrap:anywhere]">{value || "—"}</dd>
                      </div>
                    ))}
                  </dl>
                  {canAccessModule("implementation", profile?.role) && (
                    <Link
                      className="admin-inline-link mt-3 min-h-9"
                      to="/implantacao/$id"
                      params={{ id: property.implementationId }}
                      search={{ secao: "historico" }}
                    >
                      <History aria-hidden /> Abrir histórico da ficha
                    </Link>
                  )}
                </details>
              </header>
              {canCheckGuide && (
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
    </div>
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
      <h2 className="px-4 pt-4 pb-3 font-semibold text-[var(--admin-primary)] sm:px-5">
        Estadias da agenda
      </h2>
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
          const today = localISODate();
          const current = stays.filter((stay) => inPeriod(stay, "abertas", today));
          const previous = stays.filter((stay) => inPeriod(stay, "arquivadas", today)).reverse();
          return (
            <>
              {current.length > 0 ? (
                <StayRows stays={current} />
              ) : (
                <p className="px-4 pb-4 text-sm text-[var(--admin-muted)] sm:px-5">
                  Nenhuma estadia atual ou futura.
                </p>
              )}
              {previous.length > 0 && (
                <Collapsible className="border-t border-[var(--admin-border)]">
                  <CollapsibleTrigger className="group flex min-h-11 w-full cursor-pointer items-center gap-2 px-4 text-sm font-medium text-[var(--admin-primary)] hover:bg-[var(--admin-surface-subtle)] sm:px-5">
                    Estadias passadas ({previous.length})
                    <ChevronDown
                      size={16}
                      className="group-data-[state=open]:rotate-180"
                      aria-hidden
                    />
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <StayRows stays={previous} />
                  </CollapsibleContent>
                </Collapsible>
              )}
            </>
          );
        }}
      </PortfolioRead>
    </Panel>
  );
}

function StayRows({ stays }: { stays: OperationalStay[] }) {
  return (
    <ul className="divide-y border-t border-[var(--admin-border)]">
      {stays.map((stay) => (
        <li key={stay.id}>
          <Link
            className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-[var(--admin-surface-subtle)] sm:px-5"
            to="/reservas/$id"
            params={{ id: stay.id }}
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
              <span className="font-medium text-[var(--admin-primary)] [overflow-wrap:anywhere]">
                {stay.code ?? "Ver reserva"}
              </span>
              <span className="text-[var(--admin-muted)] tabular-nums">
                <time dateTime={stay.checkin}>{formatCalendarDate(stay.checkin)}</time> →{" "}
                <time dateTime={stay.checkout}>{formatCalendarDate(stay.checkout)}</time>
              </span>
            </div>
            <ChevronRight size={16} className="shrink-0 text-[var(--admin-muted)]" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}
