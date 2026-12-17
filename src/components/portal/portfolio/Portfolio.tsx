import { useState } from "react";
import { CalendarDays, House, LogOut, LockKeyhole, RotateCw } from "lucide-react";
import { PortalShell, PortalEmptyState } from "@/components/portal/PortalExperience";
import { StayoLogo } from "@/components/brand/StayoLogo";
import { longDayLabel } from "@/lib/local-date";
import { Calendars, Overview } from "./Calendars";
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
};
const tabs = [
  ["Início", House],
  ["Calendário", CalendarDays],
] as const;
type Page = (typeof tabs)[number][0];

export function Portfolio({
  properties,
  today,
  now,
  retry,
  exit,
  onRange,
  refreshing,
  rangeError,
}: PortfolioProps) {
  const [page, setPage] = useState<Page>("Início");
  const [selected, select] = useState("");
  const [day, setDay] = useState(today);
  // A seleção é só um filtro de tela sobre a projeção atual do servidor.
  const active = properties.length === 1 ? properties[0]!.ref : selected;
  const shown = active ? properties.filter((p) => p.ref === active) : properties;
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
    properties: rangeError
      ? shown.map((p) => ({ ...p, nights: {}, validThrough: null, lastReliableAt: null }))
      : shown,
    now,
    retry,
    open,
    onRange,
    refreshing,
    rangeError,
  };
  return (
    <PortalShell framed={false} showBrand={false} footer="As datas seguem o horário de Brasília.">
      <div className="op-portfolio">
        <header>
          <div className="op-brand">
            <StayoLogo variant="square-green" />
            <span>Portal do proprietário</span>
          </div>
          <nav aria-label="Portal">
            {tabs.map(([label, Icon]) => (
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
              {page === "Início" ? longDayLabel(today) : "Ocupação por noite"}
            </p>
            <h1>
              {page === "Início"
                ? properties.length === 1
                  ? "Seu imóvel"
                  : "Seus imóveis"
                : properties.length === 1
                  ? shown[0]!.label
                  : page}
            </h1>
          </div>
          {properties.length > 1 && (
            <select
              className="op-select"
              aria-label="Imóvel"
              value={active}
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
        <div role="status" aria-live="polite">
          {refreshing ? (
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
          ) : null}
        </div>
        {!shown.length ? (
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
