import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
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
  monthDays,
  monthTitle,
  movement,
  monday,
  nextMovement,
  nightAt,
  sequence,
  shiftMonth,
  shortDay,
  type Property,
  type Night,
} from "./calendar";

const weekdays = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
function Mark({ night }: { night: Night }) {
  return (
    <span className="op-mark" data-state={night.state} aria-hidden="true">
      {labels[night.state][0]}
    </span>
  );
}
function detail(n: Night) {
  return [
    labels[n.state][1],
    movement(n),
    n.quality !== "verified" && n.state !== "unknown" ? "Atualização pendente" : "",
    n.continues ? "Continuação da estadia" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
function Legend() {
  return (
    <div className="op-legend" aria-label="Legenda">
      {(Object.keys(labels) as Night["state"][]).map((state) => (
        <span key={state}>
          <span className="op-mark" data-state={state} aria-hidden="true">
            {labels[state][0]}
          </span>
          {labels[state][1]}
        </span>
      ))}
    </div>
  );
}
function Checked({ property: p }: { property: Property }) {
  const instant = Date.parse(p.lastReliableAt ?? "");
  return (
    <span className="op-checked">
      <Clock3 size={14} />
      {Number.isFinite(instant)
        ? "Última leitura em " +
          new Intl.DateTimeFormat("pt-BR", {
            day: "2-digit",
            month: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
            timeZone: OPERATION_TIME_ZONE,
          }).format(instant)
        : "Sem leitura confirmada"}
    </span>
  );
}
type DayProps = { day: string; now: number; retry: () => void };
export function Overview({
  properties,
  day,
  now,
  retry,
  open,
  photo,
}: DayProps & {
  properties: Property[];
  open: (p: Property) => void;
  photo: (p: Property) => string | undefined;
}) {
  return (
    <div className="op-cards">
      {properties.map((p) => {
        const n = nightAt(p, day, now);
        const next = nextMovement(p, day, now);
        const src = photo(p);
        return (
          <article key={p.ref} className="op-card">
            {src && <img src={src} alt="" className="op-photo" />}
            <div className="op-body">
              <div className="op-row">
                <h2>{p.label}</h2>
                <span className="op-badge" data-state={n.state}>
                  {labels[n.state][1]}
                </span>
              </div>
              <p className="op-today">
                {n.state === "unknown"
                  ? "Ainda não conseguimos confirmar esta noite."
                  : n.quality !== "verified"
                    ? "Atualização pendente"
                    : movement(n)
                      ? [movement(n) + " hoje", next].filter(Boolean).join(" · ")
                      : (next ?? "Sem movimentação confirmada para hoje.")}
              </p>
              <Checked property={p} />
              <div className="op-strip" aria-label="Próximas sete noites">
                {sequence(day, 7).map((date) => {
                  const row = nightAt(p, date, now);
                  return (
                    <span
                      key={date}
                      role="img"
                      title={detail(row)}
                      aria-label={shortDay(date) + " · " + detail(row)}
                    >
                      <small>{Number(date.slice(-2))}</small>
                      <Mark night={row} />
                    </span>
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
                {n.quality !== "verified" && (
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
  );
}

type CalendarProps = DayProps & {
  properties: Property[];
  single: boolean;
  today: string;
  setDay: (d: string) => void;
  open: (p: Property) => void;
};
function widthGroup() {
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
  const days = monthly
    ? monthDays(day)
    : sequence(
        width === 5 && day >= anchor && day < addDaysISO(anchor, 5)
          ? anchor
          : width === 5
            ? day
            : monday(day),
        width,
      );
  const start = days[0]!,
    end = days[days.length - 1]!;
  const offset = (parseCalendarDate(start)!.getUTCDay() + 6) % 7;
  const missing = properties.every((p) => days.every((d) => !p.nights[d]));
  const title = monthly
    ? monthTitle(day)
    : shortDay(start) + " – " + shortDay(end) + " " + end.slice(0, 4);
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
        aria-label={[p.label, longDayLabel(date), detail(n)].join(" · ")}
        onClick={() => {
          setDay(date);
          if (window.innerWidth < 860)
            requestAnimationFrame(() => agenda.current?.scrollIntoView({ block: "nearest" }));
        }}
      >
        {single && <span>{Number(date.slice(-2))}</span>}
        <Mark night={n} />
        {single && (
          <small aria-hidden="true">
            {n.continues
              ? "…"
              : n.departure && n.arrival
                ? "↕"
                : n.departure
                  ? "↑"
                  : n.arrival
                    ? "↓"
                    : ""}
          </small>
        )}
      </button>
    );
  };
  const rows = (date: string) => (
    <div className="op-agenda" key={date}>
      <h3>{longDayLabel(date)}</h3>
      {properties.map((p) => {
        const n = nightAt(p, date, now);
        return (
          <div className="op-event" key={p.ref}>
            <Mark night={n} />
            <div>
              {!single && <strong>{p.label}</strong>}
              <p>{detail(n)}</p>
              {n.state === "unknown" && <p>Ainda não conseguimos confirmar esta data.</p>}
              {single && n.quality === "verified" && nextMovement(p, date, now) && (
                <p>{nextMovement(p, date, now)}</p>
              )}
              {single && <Checked property={p} />}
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
        <button type="button" className="op-action" onClick={() => jump(today)}>
          Hoje
        </button>
        <button type="button" className="op-action" onClick={() => setList(!list)}>
          {list ? <CalendarDays size={16} /> : <List size={16} />}
          {list ? "Grade" : "Lista"}
        </button>
      </div>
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
        {complete < properties.length && (
          <div className="op-alert" role="status">
            <span>
              {missing
                ? "Este período está fora da prévia."
                : single
                  ? "Há noites em confirmação."
                  : complete + " de " + properties.length + " imóveis com leitura completa."}
            </span>
            {!missing && (
              <button
                type="button"
                onClick={retry}
                aria-label="Tentar novamente"
                className="op-icon"
              >
                <RotateCw size={17} />
              </button>
            )}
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
              <div className="op-grid" style={{ "--op-days": days.length } as React.CSSProperties}>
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
          <p className="op-key">↓ Entrada · ↑ Saída · ↕ Saída e entrada · … Continuação</p>
        )}
      </article>
      <section ref={agenda} aria-label="Agenda" aria-live="polite" className="op-card op-body">
        {list ? days.map(rows) : rows(day)}
      </section>
    </>
  );
}
