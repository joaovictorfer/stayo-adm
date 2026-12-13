import { propertyLabel } from "@/lib/property-label";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, ArrowRight, CheckCircle2, Wallet } from "lucide-react";

import { OperationalIssues } from "./OperationalIssues";
import { PayoutPropertyPhoto } from "@/components/admin/PayoutPropertyPicker";
import { Button } from "@/components/ui/button";
import { formatMoneyText } from "@/components/ui/money-input";
import { dashboardPayoutQuery } from "@/lib/api/dashboard";
import { localISODate } from "@/lib/local-date";
import { payoutDueDate } from "@/lib/payout-closing";
import { previousCompetence } from "@/lib/payout-statement";

export interface DashboardPayoutProperty {
  id: string;
  code: string;
  nickname?: string | null;
  condominium_name?: string | null;
  unit?: string | null;
}

const propertyName = (p: DashboardPayoutProperty) => propertyLabel(p);

/** Painel da tela inicial: saldos de repasse do mês anterior, derivados (nunca gravados). */
export function DashboardPayoutPanel({
  properties,
  covers,
}: {
  properties: DashboardPayoutProperty[];
  covers: Record<string, string>;
}) {
  const month = previousCompetence(new Date(localISODate()));
  const ids = properties.map((p) => p.id);
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const q = useQuery(dashboardPayoutQuery(month, ids));

  const monthLabel = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const due = new Date(`${payoutDueDate(month)}T12:00:00Z`).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "long",
    timeZone: "UTC",
  });
  const rows = q.data ?? [];
  const hasData = rows.length > 0;
  const unavailable = q.isError || q.isPaused;
  const pendingRows = rows.filter((r) => r.state === "a_repassar");
  const incompleteRows = rows.filter((r) => r.state === "incompleto" || r.state === "preliminar");
  const paidCount = rows.filter((r) => r.state === "ok").length;
  const totalPending = pendingRows.reduce((acc, r) => acc + r.balance, 0);
  const byId = new Map(properties.map((p) => [p.id, p]));
  const listed = [...incompleteRows, ...pendingRows, ...rows.filter((r) => r.state === "ok")].slice(
    0,
    6,
  );

  return (
    <section aria-label="Repasses do mês" className="dashboard-payout flex flex-col gap-4">
      <div className="dashboard-payout-summary flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2>
            Repasses <span>· {monthLabel}</span>
          </h2>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[var(--admin-text)]">
            {!hasData || (!pendingRows.length && incompleteRows.length > 0)
              ? "—"
              : `R$ ${formatMoneyText(totalPending)}`}
          </p>
          <p className="dashboard-balance-caption">
            {incompleteRows.length ? "Saldo parcial · há imóveis a conferir" : "Saldo pendente"}
          </p>
          <p className="dashboard-payout-deadline">Repasse até {due}</p>
        </div>
        <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[var(--admin-info-soft)] text-[var(--admin-primary)]">
          <Wallet className="size-5" />
        </span>
      </div>

      <div className="dashboard-payout-counts grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-[var(--admin-surface-subtle)] px-2 py-2.5">
          <p className="text-lg font-bold tabular-nums text-[var(--admin-text)]">
            {!hasData ? "—" : pendingRows.length}
          </p>
          <p className="text-[11px] text-[var(--admin-muted)]">a repassar</p>
        </div>
        <div className="rounded-xl bg-[var(--admin-surface-subtle)] px-2 py-2.5">
          <p className="text-lg font-bold tabular-nums text-[var(--admin-text)]">
            {!hasData ? "—" : incompleteRows.length}
          </p>
          <p className="text-[11px] text-[var(--admin-muted)]">a conferir</p>
        </div>
        <div className="rounded-xl bg-[var(--admin-surface-subtle)] px-2 py-2.5">
          <p className="text-lg font-bold tabular-nums text-[var(--admin-text)]">
            {!hasData ? "—" : paidCount}
          </p>
          <p className="text-[11px] text-[var(--admin-muted)]">em dia</p>
        </div>
      </div>

      <OperationalIssues sources={{ Repasses: q }} />
      {ids.length === 0 ? (
        <p className="text-sm text-[var(--admin-muted)]">Nenhum imóvel habilitado para repasse.</p>
      ) : unavailable && !hasData ? null : q.isPending ? (
        <div className="grid gap-2">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-12 animate-pulse rounded-xl bg-[var(--admin-surface-subtle)]"
            />
          ))}
        </div>
      ) : listed.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-[var(--admin-muted)]">
          <CheckCircle2 className="size-4 text-[var(--admin-primary)]" /> Nenhum lançamento de
          repasse nesta competência.
        </p>
      ) : (
        <ul className="grid gap-1.5">
          {listed.map((r) => {
            const p = byId.get(r.implementationId);
            if (!p) return null;
            return (
              <li key={r.implementationId}>
                <Link
                  to="/financeiro/repasses"
                  search={{ imovel: r.implementationId, mes: month }}
                  className="dashboard-payout-row flex items-center justify-between gap-3 rounded-lg border border-transparent px-3 py-2.5 text-sm"
                >
                  <span className="dashboard-payout-property">
                    <PayoutPropertyPhoto url={covers[p.id]} name={propertyName(p)} />
                    <span className="min-w-0">
                      <strong className="whitespace-normal! [overflow-wrap:anywhere]">
                        {propertyLabel(p)}
                      </strong>
                      <small>{p.code}</small>
                    </span>
                  </span>
                  {r.state === "preliminar" ? (
                    <span className="dashboard-payment-state is-incomplete">Preliminar</span>
                  ) : r.state === "incompleto" ? (
                    <span className="dashboard-payment-state is-incomplete">
                      <AlertTriangle className="size-3.5" /> {r.missing} sem valor
                    </span>
                  ) : r.state === "a_repassar" ? (
                    <span className="dashboard-payment-amount">
                      R$ {formatMoneyText(r.balance)}
                      <small className="dashboard-payment-state is-pending">Pendente</small>
                    </span>
                  ) : (
                    <span className="dashboard-payment-state is-paid">
                      <CheckCircle2 className="size-3.5" /> Em dia
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      <Button asChild className="dashboard-payout-action mt-auto w-full">
        <Link to="/financeiro/repasses" search={{ imovel: undefined, mes: month }}>
          Ver demonstrativos <ArrowRight />
        </Link>
      </Button>
    </section>
  );
}
