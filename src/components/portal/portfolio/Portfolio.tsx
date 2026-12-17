import { useState } from "react";
import { CalendarDays, House, LogOut, LockKeyhole, RotateCw, FileText, Clock3 } from "lucide-react";
import { PortalShell, PortalEmptyState } from "@/components/portal/PortalExperience";
import { StayoLogo } from "@/components/brand/StayoLogo";
import { longDayLabel } from "@/lib/local-date";
import { Calendars, Overview } from "./Calendars";
import { DirectReports, type DirectAccess } from "./DirectReports";
import { type Property } from "./calendar";
import "./portfolio.css";

export type PortfolioProps = {
  status: "ready";
  properties: Property[];
  today: string;
  now: number;
  retry: () => void;
  exit: () => void;
  onRange: (from: string, until: string) => void;
  refreshing: boolean;
  rangeError: boolean;
  direct?: DirectAccess;
};
const tabs = [
  ["Início", House],
  ["Calendário", CalendarDays],
] as const;
const directTabs = [...tabs, ["Relatórios", FileText]] as const;
type Page = (typeof directTabs)[number][0];
const disconnected = () => {};

export function Portfolio(props: PortfolioProps) {
  return <PortfolioBody key={props.direct?.code} {...props} />;
}

function PortfolioBody({
  properties,
  today,
  now,
  retry,
  exit,
  onRange,
  refreshing,
  rangeError,
  direct,
}: PortfolioProps) {
  const [page, setPage] = useState<Page>("Início");
  const [selected, select] = useState("");
  const [day, setDay] = useState(today);
  // A seleção é só um filtro de tela sobre a projeção atual do servidor.
  // Uma publicação anterior pode existir mesmo sem imóvel em operação hoje.
  const reportsPage = direct && page === "Relatórios";
  const choices = new Map(properties.map((p) => [p.ref, p.label]));
  if (reportsPage) {
    for (const report of direct.reports)
      if (!choices.has(report.propertyRef)) choices.set(report.propertyRef, report.label);
  }
  const filter = direct && !choices.has(selected) ? "" : selected;
  const active = choices.size === 1 ? [...choices.keys()][0]! : filter;
  const shown = active ? properties.filter((p) => p.ref === active) : properties;
  function pageTitle() {
    if (page === "Relatórios") return page;
    if (page === "Calendário") return properties.length === 1 ? properties[0]!.label : page;
    if (direct && !properties.length) return "Seu portal";
    return properties.length === 1 ? "Seu imóvel" : "Seus imóveis";
  }
  const navigate = (target: Page) => {
    setPage(target);
    window.scrollTo({ top: 0 });
  };
  function open(p: Property, date?: string) {
    if (page === "Início") setDay(date ?? today);
    select(p.ref);
    navigate("Calendário");
  }
  const shared = {
    // O endereço pessoal não habilita o leitor de reservas do Admin.
    properties:
      direct || rangeError
        ? shown.map((p) => ({ ...p, nights: {}, validThrough: null, lastReliableAt: null }))
        : shown,
    now,
    retry,
    open,
    onRange: direct ? disconnected : onRange,
    refreshing,
    rangeError: !!direct || rangeError,
  };
  return (
    <PortalShell
      framed={false}
      showBrand={false}
      footer={
        direct
          ? "Este link é pessoal. Guarde-o em segurança."
          : "As datas seguem o horário de Brasília."
      }
    >
      <div className="op-portfolio" data-direct={direct ? "" : undefined}>
        <header>
          <div className="op-brand">
            <StayoLogo variant="square-green" />
            <span>
              Portal do proprietário
              {direct && (
                <small className="op-code">
                  Código <strong>{direct.code}</strong>
                </small>
              )}
            </span>
          </div>
          <nav aria-label="Portal">
            {(direct ? directTabs : tabs).map(([label, Icon]) => (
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
                : reportsPage
                  ? "Por competência"
                  : "Ocupação por noite"}
            </p>
            <h1>{pageTitle()}</h1>
          </div>
          {choices.size > 1 && (
            <select
              className="op-select"
              aria-label="Imóvel"
              value={active}
              onChange={(e) => select(e.target.value)}
            >
              <option value="">Todos os imóveis</option>
              {[...choices].map(([ref, label]) => (
                <option key={ref} value={ref}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </div>
        <div role="status" aria-live="polite">
          {direct?.reviewing && (
            <div className="op-alert op-direct-review">
              <Clock3 size={17} aria-hidden />
              <span>
                <strong>Vínculo em revisão</strong> · Os imóveis em análise ficam ocultos até a
                conferência da Stayo.
              </span>
            </div>
          )}
          {direct && !reportsPage && shown.length > 0 && (
            <div className="op-direct-notice">
              <CalendarDays size={20} aria-hidden />
              <span>
                <strong>Calendário ainda não conectado.</strong> Para confirmar uma data, fale com a
                equipe Stayo.
              </span>
            </div>
          )}
          {!direct &&
            (refreshing ? (
              <div className="op-loading">
                <RotateCw size={15} /> Atualizando calendário…
              </div>
            ) : rangeError ? (
              <div className="op-alert">
                <span>Não foi possível consultar as noites deste período.</span>
                <button type="button" className="op-link" onClick={retry}>
                  <RotateCw size={16} /> Tentar novamente
                </button>
              </div>
            ) : null)}
        </div>
        {reportsPage ? (
          <DirectReports key={active} access={direct} property={active} />
        ) : direct && !properties.length ? (
          <PortalEmptyState
            icon={<House />}
            title="Boas-vindas à Stayo"
            description="Seu acesso está pronto. Assim que um imóvel for liberado, ele aparecerá aqui neste mesmo link."
            action={
              direct.reports.length
                ? { label: "Ver relatórios", onClick: () => navigate("Relatórios") }
                : { label: "Atualizar", onClick: retry }
            }
          />
        ) : !shown.length ? (
          <PortalEmptyState
            icon={<LockKeyhole />}
            title={properties.length ? "Selecione um imóvel" : "Nenhum imóvel disponível"}
            description={
              properties.length
                ? "Sua seleção mudou. Confira os imóveis disponíveis acima."
                : "Ainda não há imóveis liberados para este acesso."
            }
            action={
              properties.length
                ? { label: "Ver todos", onClick: () => select("") }
                : { label: "Tentar novamente", onClick: retry }
            }
          />
        ) : page === "Início" ? (
          <Overview {...shared} day={today} />
        ) : (
          <Calendars
            {...shared}
            single={!!active}
            today={today}
            day={day}
            setDay={setDay}
            back={properties.length > 1 && active ? () => select("") : undefined}
          />
        )}
      </div>
    </PortalShell>
  );
}
