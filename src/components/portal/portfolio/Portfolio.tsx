import { useState } from "react";
import {
  CalendarDays,
  ChevronRight,
  FileText,
  House,
  LogOut,
  LockKeyhole,
  ArrowLeft,
} from "lucide-react";
import {
  PortalShell,
  PortalEmptyState,
  PortalSkeleton,
} from "@/components/portal/PortalExperience";
import { StayoLogo } from "@/components/brand/StayoLogo";
import { MonthPicker } from "@/components/ui/month-picker";
import { longDayLabel } from "@/lib/local-date";
import { Calendars, Overview } from "./Calendars";
import { monthTitle, type Property, shiftMonth } from "./calendar";
import "./portfolio.css";

export type Report = {
  kind: "Mensal" | "Anual" | "Consolidado";
  refs: string[];
  period: string;
  version: number;
  published: string;
} & (
  | { status: "Final"; balance: string; lines: { label: string; amount: string }[] }
  | { status: "Preliminar"; reason: string }
);

// Dados já filtrados e projetados pelo servidor, nunca parâmetros de autorização.
type View = {
  properties: Property[];
  reports: Report[] | null;
  today: string;
  now: number;
  photo: (p: Property) => string | undefined;
  retry: () => void;
  exit: () => void;
};
type State =
  { status: "loading" | "closed" | "denied"; retry: () => void } | ({ status: "ready" } & View);
type Page = "Início" | "Calendário" | "Relatórios";
const tabs = [
  ["Início", House],
  ["Calendário", CalendarDays],
  ["Relatórios", FileText],
] as const;
const periodTitle = (r: Report) => (r.kind === "Anual" ? r.period : monthTitle(r.period + "-01"));

function Reports({
  reports,
  selected,
  today,
  properties,
  initial,
}: {
  reports: Report[];
  initial: Report | null;
  selected: string;
  today: string;
  properties: Property[];
}) {
  const [kind, change] = useState<Report["kind"]>(initial?.kind ?? "Mensal");
  const [month, setMonth] = useState(
    initial
      ? initial.kind === "Anual"
        ? initial.period + "-01"
        : initial.period
      : shiftMonth(today, -1).slice(0, 7),
  );
  const period = kind === "Anual" ? month.slice(0, 4) : month;
  const filtered = reports.filter(
    (r) => r.kind === kind && (!selected || (r.refs.length === 1 && r.refs[0] === selected)),
  );
  const match = filtered.filter((r) => r.period === period);
  const previous = filtered.filter((r) => r.period !== period);
  const title = (r: Report) =>
    r.refs.map((ref) => properties.find((p) => p.ref === ref)?.label).join(" · ");
  return (
    <>
      <div className="op-tabs">
        {(["Mensal", "Anual", "Consolidado"] as const).map((t) => (
          <button type="button" key={t} aria-pressed={t === kind} onClick={() => change(t)}>
            {t}
          </button>
        ))}
      </div>
      {kind === "Anual" ? (
        <select
          className="op-select"
          aria-label="Ano"
          value={period}
          onChange={(e) => setMonth(e.target.value + month.slice(4))}
        >
          {Array.from(new Set([period, today.slice(0, 4), ...filtered.map((r) => r.period)]))
            .sort()
            .reverse()
            .map((y) => (
              <option key={y}>{y}</option>
            ))}
        </select>
      ) : (
        <MonthPicker
          required
          value={month}
          onValueChange={setMonth}
          aria-label="Competência"
          className="op-select"
        />
      )}
      {match.length === 0 && (
        <section className="op-card op-body">
          <h2>Ainda não há relatórios publicados para este período.</h2>
        </section>
      )}
      {match.map((r) => (
        <article key={r.refs.join("/")} className="op-card op-body">
          <div className="op-row">
            <h2>{title(r)}</h2>
            <span className="op-badge">{r.status}</span>
          </div>
          <p className="op-meta">
            {periodTitle(r)} · Versão {r.version} · Publicado em {r.published}
          </p>
          {r.status === "Final" ? (
            <>
              <div className="op-balance">
                Saldo a repassar<strong>{r.balance}</strong>
              </div>
              <details>
                <summary>Ver composição</summary>
                {r.lines.map((line) => (
                  <div className="op-row op-line-item" key={line.label}>
                    <span>{line.label}</span>
                    <strong>{line.amount}</strong>
                  </div>
                ))}
              </details>
            </>
          ) : (
            <p>{r.reason}</p>
          )}
          <p className="op-checked">
            <LockKeyhole size={15} />
            PDF indisponível nesta prévia.
          </p>
        </article>
      ))}
      {previous.length > 0 && (
        <div className="op-card op-body">
          <h2>Outras competências</h2>
          {previous.map((r) => (
            <button
              type="button"
              key={r.period + r.refs.join("/")}
              className="op-history"
              onClick={() => setMonth(r.kind === "Anual" ? r.period + month.slice(4) : r.period)}
            >
              {title(r)} · {periodTitle(r)} · {r.status} <ChevronRight size={16} />
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function Wallet({ properties, reports, today, now, photo, retry, exit }: View) {
  const [page, setPage] = useState<Page>("Início");
  const [selected, select] = useState(properties.length === 1 ? properties[0]!.ref : "");
  const [day, setDay] = useState(today);
  const [initial, setInitial] = useState<Report | null>(null);
  const shown = selected ? properties.filter((p) => p.ref === selected) : properties;
  const allowed =
    reports?.filter(
      (r) => r.refs.length > 0 && r.refs.every((ref) => properties.some((p) => p.ref === ref)),
    ) ?? null;
  const recent = allowed?.filter(
    (r) => !selected || (r.refs.length === 1 && r.refs[0] === selected),
  )[0];
  const navigate = (target: Page, report: Report | null = null) => {
    setInitial(report);
    setPage(target);
    window.scrollTo({ top: 0 });
  };
  function open(p: Property) {
    if (page === "Início") setDay(today);
    select(p.ref);
    navigate("Calendário");
  }
  if (!shown.length)
    return (
      <PortalEmptyState
        title="Acesso indisponível"
        description="Não foi possível confirmar seu acesso agora."
        action={{ label: "Tentar novamente", onClick: retry }}
      />
    );
  return (
    <div className="op-portfolio">
      <header>
        <div className="op-brand">
          <StayoLogo variant="square-green" />
          <span>
            Portal do proprietário<small>Prévia · Dados fictícios</small>
          </span>
        </div>
        <nav aria-label="Portal">
          {tabs
            .filter(([label]) => label !== "Relatórios" || allowed !== null)
            .map(([label, Icon]) => (
              <button
                type="button"
                key={label}
                aria-current={page === label ? "page" : undefined}
                onClick={() => navigate(label)}
              >
                <Icon size={19} />
                {label}
              </button>
            ))}
        </nav>
        <button type="button" className="op-action" onClick={exit}>
          <LogOut size={17} />
          Sair
        </button>
      </header>
      <div className="op-title">
        <div>
          <p className="op-kicker">
            {page === "Início"
              ? longDayLabel(today)
              : page === "Calendário"
                ? "Ocupação por noite"
                : "Demonstrativos"}
          </p>
          <h1>
            {page === "Início"
              ? "Seus imóveis"
              : page === "Calendário" && properties.length === 1
                ? shown[0]!.label
                : page}
          </h1>
        </div>
        {properties.length > 1 && (
          <select
            className="op-select"
            aria-label="Imóvel"
            value={selected}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">Todos os imóveis</option>
            {properties.map((p) => (
              <option key={p.ref} value={p.ref}>
                {p.label}
              </option>
            ))}
          </select>
        )}
      </div>
      {page === "Início" && (
        <>
          <Overview
            properties={shown}
            day={today}
            now={now}
            open={open}
            photo={photo}
            retry={retry}
          />
          {recent && (
            <button
              className="op-feature"
              type="button"
              onClick={() => {
                select(recent.refs.length === 1 ? recent.refs[0]! : "");
                navigate("Relatórios", recent);
              }}
            >
              <FileText size={24} />
              <span>
                <small>
                  Último relatório ·{" "}
                  {recent.refs
                    .map((ref) => properties.find((p) => p.ref === ref)?.label)
                    .join(" · ")}
                </small>
                {periodTitle(recent)} · {recent.status}
              </span>
              <ChevronRight />
            </button>
          )}
        </>
      )}
      {page === "Calendário" && (
        <>
          {properties.length > 1 && selected && (
            <button className="op-link op-back" type="button" onClick={() => select("")}>
              <ArrowLeft size={16} />
              Todos os imóveis
            </button>
          )}
          <Calendars
            key={selected}
            single={!!selected}
            properties={shown}
            now={now}
            today={today}
            day={day}
            setDay={setDay}
            open={open}
            retry={retry}
          />
        </>
      )}
      {page === "Relatórios" && allowed !== null && (
        <Reports
          initial={initial}
          reports={allowed}
          today={today}
          selected={selected}
          properties={properties}
        />
      )}
    </div>
  );
}

export function Portfolio(props: State) {
  const empty = props.status === "ready" && !props.properties.length;
  return (
    <PortalShell
      framed={false}
      showBrand={false}
      footer="Prévia de navegação com dados fictícios. Nenhuma reserva ou transação real."
    >
      {props.status === "loading" ? (
        <PortalSkeleton />
      ) : props.status === "ready" && !empty ? (
        <Wallet {...props} />
      ) : (
        <PortalEmptyState
          icon={<LockKeyhole />}
          title={props.status === "closed" ? "Prévia encerrada" : "Acesso indisponível"}
          description={
            props.status === "closed"
              ? "Os dados foram retirados da tela."
              : "Não foi possível confirmar seu acesso agora."
          }
          action={{
            label: props.status === "closed" ? "Reabrir prévia" : "Tentar novamente",
            onClick: props.retry,
          }}
        />
      )}
    </PortalShell>
  );
}
