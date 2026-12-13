import { localISODate, formatCalendarDate } from "@/lib/local-date";
import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { CalendarDays, CalendarRange, Clock3 } from "lucide-react";
import { useState } from "react";

import {
  AdminEmptyState,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/AdminPrimitives";
import { CompactSearch, ModuleTabs, PortfolioMetric } from "@/components/admin/PhaseOnePatterns";
import { PortfolioRead } from "@/components/admin/PortfolioRead";
import {
  operationalStaysQuery,
  inPeriod,
  stayCalendarLabel,
  type Period,
} from "@/lib/api/portfolio";

export const Route = createFileRoute("/reservas/")({
  head: () => ({
    meta: [
      { title: "Reservas — Stayo Admin" },
      { name: "description", content: "Carteira de reservas da operação Stayo." },
      { property: "og:title", content: "Reservas — Stayo Admin" },
      { property: "og:description", content: "Carteira de reservas da operação Stayo." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ReservationsPage,
});

function ReservationsPage() {
  const query = useQuery(operationalStaysQuery());
  const [q, setQ] = useState("");
  const [period, setPeriod] = useState<Period>("abertas");
  const today = localISODate();

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Hospedagens"
        title="Reservas"
        description="Estadias registradas na agenda do Admin. A situação no APP e o web check-in ficam no detalhe de cada reserva vinculada."
      />
      <PortfolioRead query={query} label="Reservas da agenda">
        {(stays) => {
          const term = q.trim().toLocaleLowerCase("pt-BR");
          const rows = stays.filter(
            (r) =>
              inPeriod(r, period, today) &&
              (!term ||
                [r.code, r.propertyName, r.channel].some((s) =>
                  s?.toLocaleLowerCase("pt-BR").includes(term),
                )),
          );
          if (period === "arquivadas") rows.reverse();
          return (
            <>
              <div className="portfolio-metrics">
                <PortfolioMetric
                  icon={CalendarRange}
                  value={stays.filter((r) => r.checkin === today).length}
                  label="Entradas hoje"
                  tone="info"
                />
                <PortfolioMetric
                  icon={Clock3}
                  value={stays.filter((r) => r.checkout === today).length}
                  label="Saídas hoje"
                />
                <PortfolioMetric
                  icon={CalendarDays}
                  value={stays.filter((r) => inPeriod(r, "30dias", today)).length}
                  label="Entradas em 30 dias"
                />
              </div>
              <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,22rem)]">
                <ModuleTabs
                  fit
                  value={period}
                  onChange={setPeriod}
                  options={[
                    { value: "abertas", label: "Atuais e futuras" },
                    { value: "30dias", label: "30 dias" },
                    { value: "inhouse", label: "Em curso" },
                    { value: "arquivadas", label: "Passadas" },
                  ]}
                />
                <CompactSearch value={q} onChange={setQ} placeholder="Imóvel, código ou canal" />
              </div>
              {!rows.length ? (
                <div className="admin-panel">
                  <AdminEmptyState
                    icon={CalendarRange}
                    title={
                      stays.length
                        ? "Nenhuma reserva neste recorte"
                        : "Nenhuma estadia na agenda do Admin"
                    }
                    description={
                      stays.length
                        ? "Altere os filtros para consultar outro período."
                        : "Confira a última sincronização antes de planejar a operação."
                    }
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  {rows.map((r) => (
                    <Link
                      key={r.id}
                      to="/reservas/$id"
                      params={{ id: r.id }}
                      className="reservation-card"
                    >
                      <span className="reservation-date">
                        <span>
                          <strong>{r.checkin.slice(8)}</strong>
                          {r.checkin.slice(5, 7)}/{r.checkin.slice(2, 4)}
                        </span>
                      </span>
                      <span className="min-w-0">
                        <b className="block truncate text-sm">
                          {r.propertyName ?? "Imóvel não informado"}
                        </b>
                        <small className="block text-[var(--admin-muted)] [overflow-wrap:anywhere]">
                          {r.code ?? "Sem código"} · {formatCalendarDate(r.checkin)} →{" "}
                          {formatCalendarDate(r.checkout)}
                          {r.channel ? " · " + r.channel : ""}
                        </small>
                      </span>
                      <AdminStatusBadge
                        tone={r.checkin === today || r.checkout === today ? "info" : "neutral"}
                      >
                        {stayCalendarLabel(r, today)}
                      </AdminStatusBadge>
                    </Link>
                  ))}
                </div>
              )}
              <p className="text-xs text-[var(--admin-muted)]">
                Os períodos são calculados pelas datas previstas na agenda. O registro da entrada ou
                da saída é consultado no APP.
              </p>
            </>
          );
        }}
      </PortfolioRead>
    </div>
  );
}
