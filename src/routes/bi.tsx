import { createFileRoute } from "@tanstack/react-router";
import {
  Building,
  CalendarCheck,
  ClipboardList,
  SquareCheck,
  Gauge,
  DollarSign,
  TrendingUp,
  Star,
} from "lucide-react";
import { useState } from "react";

import { PageHeader } from "../components/data/ListStates";
import { IndicatorCard, PeriodFilter } from "../components/patterns/IndicatorCard";
import { OperationalIssues } from "@/components/admin/OperationalIssues";
import { useDashboardSources } from "@/lib/use-dashboard-sources";
import { formatCalendarDate } from "@/lib/local-date";

export const Route = createFileRoute("/bi")({
  head: () => ({
    meta: [
      { title: "BI — Stayo Admin" },
      { name: "description", content: "Indicadores gerais da operação Stayo." },
      { property: "og:title", content: "BI — Stayo Admin" },
      { property: "og:description", content: "Indicadores gerais da operação Stayo." },
    ],
  }),
  component: BiPage,
});

type PeriodValue = "7" | "14" | "30";
const periodOptions: { value: PeriodValue; label: string }[] = [
  { value: "7", label: "7d" },
  { value: "14", label: "14d" },
  { value: "30", label: "30d" },
];

function PlaceholderCard({
  icon,
  label,
}: {
  icon: React.ComponentType<{ size?: number; className?: string }>;
  label: string;
}) {
  return (
    <div
      className="rounded-[var(--radius-card)] border p-4"
      style={{ backgroundColor: "var(--stayo-surface)", borderColor: "var(--stayo-border)" }}
    >
      <div className="flex items-center justify-between">
        <p className="text-xs uppercase tracking-wide" style={{ color: "var(--stayo-ink-muted)" }}>
          {label}
        </p>
        <span
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
          style={{ backgroundColor: "var(--stayo-forest-soft)", color: "var(--stayo-forest)" }}
        >
          {(() => {
            const Icon = icon;
            return <Icon size={15} />;
          })()}
        </span>
      </div>
      <p
        className="mt-2 text-3xl"
        style={{ fontFamily: "var(--stayo-font-display)", color: "var(--stayo-ink-muted)" }}
      >
        —
      </p>
      <p className="mt-1 text-[11px]" style={{ color: "var(--stayo-ink-muted)" }}>
        Fonte indisponível no BI
      </p>
    </div>
  );
}

function BiPage() {
  const [period, setPeriod] = useState<PeriodValue>("30");
  const {
    connected,
    available,
    today,
    period: range,
    portfolio,
    moves,
    tasks,
    schedule,
  } = useDashboardSources(Number(period) as 7 | 14 | 30);
  if (!available)
    return (
      <>
        <PageHeader title="BI" />
        <p role="status">
          {connected
            ? "Indicadores indisponíveis para este perfil."
            : "Admin desconectado. Indicadores indisponíveis."}
        </p>
      </>
    );

  return (
    <>
      <PageHeader title="BI">
        <PeriodFilter value={period} onChange={setPeriod} options={periodOptions} />
      </PageHeader>
      <p className="text-sm text-[var(--admin-muted)]">
        Carteira atual. Entradas e vistorias de {formatCalendarDate(today)} a{" "}
        {formatCalendarDate(range.end)}.
      </p>
      {[portfolio, moves, tasks].some((query) => query.isPending && !query.isPaused) && (
        <p role="status" className="text-sm">
          Consultando indicadores…
        </p>
      )}
      <OperationalIssues
        sources={{
          "Carteira de imóveis": portfolio,
          "Reservas importadas": moves,
          Vistorias: tasks,
        }}
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <IndicatorCard
          icon={Building}
          label="Imóveis em operação"
          value={portfolio.data?.operating ?? "—"}
        />
        <IndicatorCard
          icon={CalendarCheck}
          label={`Entradas nos próximos ${period} dias`}
          value={schedule.arrivals ?? "—"}
        />
        <IndicatorCard
          icon={ClipboardList}
          label="Em implantação"
          value={portfolio.data?.implementing.length ?? "—"}
        />
        <IndicatorCard
          icon={SquareCheck}
          label="Vistorias agendadas em aberto"
          value={schedule.inspections ?? "—"}
        />
        <PlaceholderCard icon={Gauge} label="Ocupação" />
        <PlaceholderCard icon={DollarSign} label="Diária média" />
        <PlaceholderCard icon={TrendingUp} label="Receita por imóvel disponível" />
        <PlaceholderCard icon={Star} label="Avaliação média" />
      </div>
    </>
  );
}
