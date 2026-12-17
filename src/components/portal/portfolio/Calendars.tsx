import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  ArrowDownUp,
  Ellipsis,
  CircleHelp,
  X,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  List,
  RotateCw,
  Clock3,
} from "lucide-react";
import { addDaysISO, longDayLabel, OPERATION_TIME_ZONE, parseCalendarDate } from "@/lib/local-date";
import {
  labels,
  calendarReadUntil,
  calendarWindow,
  monthTitle,
  movement,
  nextMovement,
  nightAt,
  sequence,
  shiftMonth,
  shortDay,
  type Property,
  type Night,
} from "./calendar";

const lastRead = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: OPERATION_TIME_ZONE,
});
const weekdays = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
function Mark({ night }: { night: Night }) {
  return (
    <span
      className="op-mark"
      data-state={night.state}
      data-pending={(night.state !== "unknown" && night.quality !== "verified") || undefined}
      aria-hidden="true"
    >
      {labels[night.state][0]}
    </span>
  );
}
function detail(n: Night) {
  return [labels[n.state][1], movement(n), notice(n), n.continues ? "Continuação da estadia" : ""]
    .filter(Boolean)
    .join(" · ");
}
function notice(n: Night) {
  if (n.quality === "stale") return "Dados desatualizados";
  if (n.quality !== "verified" && n.state !== "unknown") return "Atualização pendente";
  return "";
}
const meanings = {
  occupied: "Há hospedagem nesta noite.",
  free: "Sem ocupação ou restrição confirmada. A venda depende das regras do imóvel.",
  owner_use: "Noite reservada para uso do proprietário.",
  blocked: "O imóvel está indisponível para hospedagem.",
  maintenance: "Noite reservada para manutenção.",
  renovation: "Noite reservada para reforma.",
  unknown: "Ainda não foi possível confirmar esta noite.",
};
function Legend() {
  const sheet = useRef<HTMLDialogElement>(null);
  const states = Object.keys(labels) as Night["state"][];
  return (
    <div className="op-legend" aria-label="Legenda">
      {states.map((state) => (
        <span key={state}>
          <span className="op-mark" data-state={state} aria-hidden="true">
            {labels[state][0]}
          </span>
          {labels[state][1]}
        </span>
      ))}
      <button
        type="button"
        onClick={() => sheet.current?.showModal()}
        className="op-link"
        aria-haspopup="dialog"
      >
        <CircleHelp size={15} /> Entenda a legenda
      </button>
      <dialog className="op-sheet" ref={sheet} aria-label="Legenda do calendário">
        <div className="op-row">
          <h2>Legenda do calendário</h2>
          <button
            type="button"
            className="op-icon"
            aria-label="Fechar legenda"
            onClick={() => sheet.current?.close()}
          >
            <X size={18} />
          </button>
        </div>
        {states.map((state) => (
          <div key={state} className="op-event">
            <span className="op-mark" data-state={state} aria-hidden="true">
              {labels[state][0]}
            </span>
            <div>
              <strong>{labels[state][1]}</strong>
              <p>{meanings[state]}</p>
            </div>
          </div>
        ))}
        <p className="op-key">
          O contorno tracejado indica atualização pendente. Cada data representa a noite que começa
          naquele dia.
        </p>
      </dialog>
    </div>
  );
}
function Checked({ property: p, now }: { property: Property; now: number }) {
  const instant = Date.parse(p.lastReliableAt ?? "");
  return (
    <span className="op-checked">
      <Clock3 size={14} />
      {Number.isFinite(instant) &&
      instant <= now &&
      /(?:Z|[+-]\d{2}:\d{2})$/.test(p.lastReliableAt ?? "")
        ? "Última leitura em " + lastRead.format(instant)
        : "Sem leitura confirmada"}
    </span>
  );
}
type DayProps = {
  day: string;
  now: number;
  retry: () => void;
  properties: Property[];
  open: (p: Property, date?: string) => void;
  onRange: (from: string, until: string) => void;
  refreshing: boolean;
  rangeError: boolean;
};
export function Overview({
  properties,
  day,
  now,
  retry,
  open,
  refreshing,
  rangeError,
  onRange,
}: DayProps) {
  const strip = useMemo(
    () => sequence(day, 7).map((date) => ({ date, title: longDayLabel(date) })),
    [day],
  );
  useEffect(() => {
    onRange(addDaysISO(day, -7), addDaysISO(day, 42));
  }, [day, onRange]);
  return (
    <>
      <div className="op-cards">
        {properties.map((p) => {
          const n = nightAt(p, day, now);
          const next = nextMovement(p, day, now);

          return (
            <article key={p.ref} className="op-card">
              <div className="op-body">
                <div className="op-row">
                  <h2>{p.label}</h2>
                  <span className="op-badge" data-state={n.state}>
                    {labels[n.state][1]}
                  </span>
                </div>
                <p className="op-today">
                  {notice(n) ||
                    (n.state === "unknown"
                      ? "Ainda não conseguimos confirmar esta noite."
                      : movement(n)
                        ? [movement(n) + " hoje", next].filter(Boolean).join(" · ")
                        : (next ?? "Sem movimentação confirmada para hoje."))}
                </p>
                <Checked now={now} property={p} />
                <div className="op-strip" aria-label="Próximas sete noites">
                  {strip.map(({ date, title }) => {
                    const row = nightAt(p, date, now);
                    return (
                      <button
                        type="button"
                        key={date}
                        onClick={() => open(p, date)}
                        title={detail(row)}
                        aria-label={p.label + " · " + title + " · " + detail(row)}
                      >
                        <small>{date === day ? "Hoje" : Number(date.slice(-2))}</small>
                        <Mark night={row} />
                      </button>
                    );
                  })}
                </div>
                <div className="op-row">
                  <button
                    type="button"
                    className="op-link"
                    onClick={() => open(p)}
                    aria-label={"Ver calendário de " + p.label}
                  >
                    Ver calendário <ArrowRight size={17} />
                  </button>
                  {!rangeError && !refreshing && n.quality !== "verified" && (
                    <button
                      className="op-retry"
                      onClick={retry}
                      type="button"
                      aria-label={"Tentar novamente em " + p.label}
                    >
                      <RotateCw size={17} />
                    </button>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>
      <Legend />
    </>
  );
}

type CalendarProps = DayProps & {
  back: (() => void) | undefined;
  single: boolean;
  today: string;
  setDay: (d: string) => void;
};
function widthGroup(): 5 | 7 | 31 {
  if (typeof window === "undefined") return 7;
  return window.innerWidth < 375 ? 5 : window.innerWidth >= 1040 ? 31 : 7;
}
export function Calendars({
  properties,
  day,
  today,
  now,
  retry,
  single,
  setDay,
  open,
  onRange,
  back,
  refreshing,
  rangeError,
}: CalendarProps) {
  const [width, setWidth] = useState(widthGroup);
  const [list, setList] = useState(false);
  const agenda = useRef<HTMLElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = grid.current;
    if (!element) return;
    const active = element.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (active && element.scrollWidth > element.clientWidth) {
      const delta = active.getBoundingClientRect().left - element.getBoundingClientRect().left;
      if (delta < (!single && width === 31 ? 160 : 0) || delta + 44 > element.clientWidth)
        element.scrollLeft += delta - element.clientWidth / 2;
    }
  }, [day, width, single, list]);
  const [anchor, setAnchor] = useState(day);
  useEffect(() => {
    const resize = () => setWidth(widthGroup());
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const monthly = single || width === 31;
  const { days, start, end, until, dayLabels } = useMemo(() => {
    const period = calendarWindow(day, anchor, single ? 31 : width);
    return {
      ...period,
      dayLabels: Object.fromEntries(period.days.map((d) => [d, longDayLabel(d)])),
    };
  }, [day, anchor, single, width]);
  const readUntil = calendarReadUntil(until, single && !list ? day : undefined);
  useEffect(() => {
    onRange(start, readUntil);
  }, [start, readUntil, onRange]);
  const offset = (parseCalendarDate(start)!.getUTCDay() + 6) % 7;
  const title = monthly
    ? monthTitle(day)
    : shortDay(start) +
      (start.slice(0, 4) === end.slice(0, 4) ? "" : " " + start.slice(0, 4)) +
      " – " +
      shortDay(end) +
      " " +
      end.slice(0, 4);
  const complete = properties.filter((p) =>
    days.every((date) => nightAt(p, date, now).quality === "verified"),
  ).length;
  const jump = (d: string) => {
    setAnchor(d);
    setDay(d);
  };
  const step = (delta: number) =>
    jump(monthly ? shiftMonth(day, delta) : addDaysISO(start, width * delta));
  const cell = (p: Property, date: string) => {
    const n = nightAt(p, date, now);
    return (
      <button
        key={date}
        type="button"
        className="op-cell"
        aria-pressed={date === day}
        aria-current={date === today ? "date" : undefined}
        aria-label={[p.label, dayLabels[date], detail(n)].join(" · ")}
        onClick={() => {
          if (!monthly && width === 5) setAnchor(start);
          setDay(date);
          if (window.innerWidth < 860)
            requestAnimationFrame(() => agenda.current?.scrollIntoView({ block: "nearest" }));
        }}
      >
        {single && <span>{Number(date.slice(-2))}</span>}
        <Mark night={n} />
        {single && (
          <small aria-hidden="true">
            {n.departure && n.arrival ? (
              <ArrowDownUp size={14} />
            ) : n.departure ? (
              <ArrowUp size={14} />
            ) : n.arrival ? (
              <ArrowDown size={14} />
            ) : n.continues ? (
              <Ellipsis size={14} />
            ) : null}
          </small>
        )}
      </button>
    );
  };
  const rows = (date: string) => (
    <div className="op-agenda" key={date}>
      <h3>{dayLabels[date]}</h3>
      {properties.map((p) => {
        const n = nightAt(p, date, now);
        const next = single && !list ? nextMovement(p, date, now) : null;
        return (
          <div className="op-event" key={p.ref}>
            <Mark night={n} />
            <div>
              {!single && <strong>{p.label}</strong>}
              <p>{detail(n)}</p>
              {n.state === "unknown" && <p>Ainda não conseguimos confirmar esta data.</p>}
              {next && <p>{next}</p>}
              {!single && (!list || n.quality === "stale") && <Checked now={now} property={p} />}
            </div>
            {!single && (
              <button
                type="button"
                aria-label={"Abrir " + p.label + " em " + date}
                className="op-icon"
                onClick={() => {
                  setDay(date);
                  open(p);
                }}
              >
                <ChevronRight size={18} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
  return (
    <>
      <div className="op-row op-tools">
        {back && (
          <button className="op-link op-back" type="button" onClick={back}>
            <ArrowLeft size={16} /> Todos os imóveis
          </button>
        )}
        <button type="button" className="op-action" onClick={() => jump(today)}>
          Hoje
        </button>
        <button type="button" className="op-action" onClick={() => setList(!list)}>
          {list ? <CalendarDays size={16} /> : <List size={16} />}
          {list ? "Grade" : "Lista"}
        </button>
      </div>
      <div className={single && !list ? "op-individual" : "op-compare"}>
        <article className="op-card op-board">
          <div className="op-row op-period">
            <button
              className="op-icon"
              type="button"
              aria-label="Período anterior"
              onClick={() => step(-1)}
            >
              <ChevronLeft />
            </button>
            <h2 aria-live="polite">{title}</h2>
            <button
              className="op-icon"
              type="button"
              aria-label="Próximo período"
              onClick={() => step(1)}
            >
              <ChevronRight />
            </button>
          </div>
          {single && <Checked now={now} property={properties[0]!} />}
          {!refreshing && !rangeError && complete < properties.length && (
            <div className="op-alert" role="status">
              <span>
                {single
                  ? "Há noites em confirmação."
                  : complete + " de " + properties.length + " imóveis com leitura completa."}
              </span>
              <button
                type="button"
                onClick={retry}
                aria-label="Tentar novamente"
                className="op-icon"
              >
                <RotateCw size={17} />
              </button>
            </div>
          )}
          {!list && (
            <div
              ref={grid}
              className="op-scroll"
              tabIndex={0}
              role="region"
              aria-label="Grade de noites"
            >
              {single ? (
                <div className="op-month">
                  {weekdays.map((w) => (
                    <b key={w}>{w}</b>
                  ))}
                  {Array.from({ length: offset }, (_, i) => (
                    <span key={i} />
                  ))}
                  {days.map((d) => cell(properties[0]!, d))}
                </div>
              ) : (
                <div
                  className="op-grid"
                  style={{ "--op-days": days.length } as React.CSSProperties}
                >
                  <div className="op-line">
                    <b className="op-pin">Imóvel</b>
                    {days.map((date, i) => (
                      <b key={date}>
                        {weekdays[(offset + i) % 7]}
                        <span>{Number(date.slice(-2))}</span>
                      </b>
                    ))}
                  </div>
                  {properties.map((p) => (
                    <div key={p.ref} className="op-line">
                      <button className="op-pin op-link" type="button" onClick={() => open(p)}>
                        {p.label}
                        <ChevronRight size={16} />
                      </button>
                      {days.map((d) => cell(p, d))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          <Legend />
          {single && !list && (
            <div className="op-key op-movements">
              <span>
                <ArrowDown size={14} /> Entrada
              </span>
              <span>
                <ArrowUp size={14} /> Saída
              </span>
              <span>
                <ArrowDownUp size={14} /> Saída e entrada
              </span>
              <span>
                <Ellipsis size={14} /> Continuação
              </span>
            </div>
          )}
        </article>
        <section ref={agenda} aria-label="Agenda" aria-live="polite" className="op-card op-body">
          {list ? days.map(rows) : rows(day)}
        </section>
      </div>
    </>
  );
}
