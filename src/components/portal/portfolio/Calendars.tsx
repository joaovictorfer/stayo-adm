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
  Moon,
  RotateCw,
  Clock3,
} from "lucide-react";
import { MonthPicker } from "@/components/ui/month-picker";
import {
  addDaysISO,
  formatCalendarDate,
  longDayLabel,
  OPERATION_TIME_ZONE,
  parseCalendarDate,
} from "@/lib/local-date";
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
  stayPeriod,
  guideSchedule,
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
function caption(state: Night["state"], guide: boolean) {
  if (guide && state === "occupied") return ["R", "Reservado"] as const;
  if (guide && state === "renovation") return ["O", "Obra"] as const;
  return labels[state];
}
function Mark({ night, guide }: { night: Night; guide: boolean }) {
  return (
    <span
      className="op-mark"
      data-state={night.state}
      data-pending={(night.state !== "unknown" && night.quality !== "verified") || undefined}
      aria-hidden="true"
    >
      {caption(night.state, guide)[0]}
    </span>
  );
}
function detail(n: Night, guide: boolean, expected?: string) {
  if (guide)
    return [
      caption(n.state, true)[1],
      expected,
      n.quality === "stale"
        ? "Dados desatualizados"
        : n.quality === "conflict"
          ? "Registros sobrepostos"
          : "",
    ]
      .filter(Boolean)
      .join(" · ");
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
function Legend({ guide }: { guide: boolean }) {
  const sheet = useRef<HTMLDialogElement>(null);
  const states: Night["state"][] = guide
    ? ["occupied", "blocked", "owner_use", "maintenance", "renovation", "unknown"]
    : (Object.keys(labels) as Night["state"][]);
  return (
    <div className="op-legend" data-guide={guide || undefined} aria-label="Legenda">
      {states.map((state) => (
        <span key={state}>
          <span className="op-mark" data-state={state} aria-hidden="true">
            {caption(state, guide)[0]}
          </span>
          {caption(state, guide)[1]}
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
              {caption(state, guide)[0]}
            </span>
            <div>
              <strong>{caption(state, guide)[1]}</strong>
              <p>{meanings[state]}</p>
            </div>
          </div>
        ))}
        <p className="op-key">
          {guide
            ? "Cada data representa uma noite. As setas indicam datas previstas da reserva. A saída não confirma que a noite seguinte está disponível."
            : "O contorno tracejado indica atualização pendente. Cada data representa a noite que começa naquele dia."}
        </p>
      </dialog>
    </div>
  );
}
const guideMessages = {
  ready: "Calendário do Guia Stayo",
  review: "Calendário em revisão",
  loading: "Consultando o Guia Stayo…",
  unavailable: "Calendário indisponível",
};
function GuideNotice({ properties, retry }: Pick<DayProps, "properties" | "retry">) {
  const available = properties.some((p) => p.guideStatus === "ready");
  const failed = properties.some((p) => p.guideStatus === "unavailable");
  const busy = properties.some((p) => p.guideStatus === "loading");
  const status = busy ? "loading" : failed ? "unavailable" : available ? "ready" : "review";
  return (
    <div className="op-direct-notice" role="status">
      <CalendarDays size={18} aria-hidden />
      <div>
        <strong>
          {status === "unavailable" && available
            ? "Alguns calendários indisponíveis"
            : guideMessages[status]}
        </strong>
        {status === "ready" && (
          <p>Leitura parcial. Datas em confirmação podem ter reservas ou bloqueios.</p>
        )}
        {status === "review" && <p>A Stayo está conferindo o vínculo com o imóvel.</p>}
        {status === "unavailable" && (
          <p>
            {available
              ? "A leitura é parcial. Tente novamente para consultar os imóveis pendentes."
              : "Não foi possível consultar o Guia Stayo neste período."}
          </p>
        )}
      </div>
      {failed && !busy && (
        <button type="button" className="op-icon" aria-label="Tentar novamente" onClick={retry}>
          <RotateCw size={17} />
        </button>
      )}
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
  const guide = properties.some((p) => !!p.guideStatus);
  const hasCalendar = !guide || properties.some((p) => p.guideStatus === "ready");
  const strip = useMemo(
    () => sequence(day, 7).map((date) => ({ date, title: longDayLabel(date) })),
    [day],
  );
  useEffect(() => {
    if (guide) onRange(day, addDaysISO(day, 7));
    else onRange(addDaysISO(day, -7), addDaysISO(day, 42));
  }, [day, onRange, guide]);
  return (
    <>
      {guide && <GuideNotice properties={properties} retry={retry} />}
      <div className="op-cards">
        {properties.map((p) => {
          if (p.guideStatus && p.guideStatus !== "ready")
            return (
              <article key={p.ref} className="op-card op-body">
                <h2>{p.label}</h2>
                {hasCalendar && <p className="op-checked">{guideMessages[p.guideStatus]}</p>}
              </article>
            );
          const n = nightAt(p, day, now);
          const next = nextMovement(p, day, now);
          const period = guide ? stayPeriod(n) : null;

          return (
            <article key={p.ref} className="op-card" data-guide={guide || undefined}>
              <div className="op-body">
                <div className="op-row">
                  <h2>{p.label}</h2>
                  <span className="op-badge" data-state={n.state}>
                    {caption(n.state, guide)[1]}
                  </span>
                </div>
                <p className="op-today">
                  {guide
                    ? period
                      ? [n.origin, period].filter(Boolean).join(" · ")
                      : n.state === "unknown"
                        ? "A disponibilidade de hoje ainda não foi confirmada."
                        : detail(n, true) + " hoje"
                    : notice(n) ||
                      (n.state === "unknown"
                        ? "Ainda não conseguimos confirmar esta noite."
                        : movement(n)
                          ? [movement(n) + " hoje", next].filter(Boolean).join(" · ")
                          : (next ?? "Sem movimentação confirmada para hoje."))}
                </p>
                {!guide && <Checked now={now} property={p} />}
                <div className="op-strip" aria-label="Próximas sete noites">
                  {strip.map(({ date, title }) => {
                    const row = nightAt(p, date, now);
                    return (
                      <button
                        type="button"
                        key={date}
                        onClick={() => open(p, date)}
                        title={detail(row, guide)}
                        aria-label={p.label + " · " + title + " · " + detail(row, guide)}
                      >
                        <small>{date === day ? "Hoje" : Number(date.slice(-2))}</small>
                        <Mark night={row} guide={guide} />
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
                  {!guide && !rangeError && !refreshing && n.quality !== "verified" && (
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
      {hasCalendar && <Legend guide={guide} />}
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
type Schedule = ReturnType<typeof guideSchedule>;
function GuideStays({
  properties,
  schedules,
}: {
  properties: Property[];
  schedules: Map<string, Schedule>;
}) {
  return (
    <section className="op-bookings" aria-label="Estadias do período">
      <h2>Estadias do período</h2>
      <p>A lista inclui apenas estadias com entrada e saída confirmadas pelo Guia.</p>
      {properties.map((property) => {
        const stays = schedules.get(property.ref)?.stays ?? [];
        const status = property.guideStatus;
        return (
          <section key={property.ref} aria-label={property.label}>
            <h3>{property.label}</h3>
            {stays.length ? (
              <ul>
                {stays.map(({ checkIn, checkOut, duration, origin }) => (
                  <li key={checkIn}>
                    <div className="op-stay">
                      {origin ? <strong>{origin}</strong> : <span>Origem em confirmação</span>}
                    </div>
                    <span>
                      Entrada
                      <time dateTime={checkIn}>{formatCalendarDate(checkIn)}</time>
                    </span>
                    <span>
                      Saída
                      <time dateTime={checkOut}>{formatCalendarDate(checkOut)}</time>
                    </span>
                    <span className="op-duration">
                      <Moon size={14} aria-hidden /> {duration}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>
                {status && status !== "ready"
                  ? guideMessages[status]
                  : "Nenhuma estadia com datas confirmadas neste período."}
              </p>
            )}
          </section>
        );
      })}
    </section>
  );
}

// Não montar de saída um mês de linhas por imóvel no celular.
function DailyAgenda({ render }: { render: () => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="op-daily" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Ver agenda diária e bloqueios</summary>
      {open && (
        <>
          <Legend guide />
          {render()}
        </>
      )}
    </details>
  );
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
  const guide = properties.some((p) => !!p.guideStatus);
  const hasCalendar = !guide || properties.some((p) => p.guideStatus === "ready");
  useEffect(() => {
    const element = grid.current;
    if (!element) return;
    const active = element.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (active && element.scrollWidth > element.clientWidth) {
      const delta = active.getBoundingClientRect().left - element.getBoundingClientRect().left;
      if (delta < (!single && width === 31 ? 160 : 0) || delta + 44 > element.clientWidth)
        element.scrollLeft += delta - element.clientWidth / 2;
    }
  }, [day, width, single, list, hasCalendar]);
  const [anchor, setAnchor] = useState(day);
  useEffect(() => {
    const resize = () => setWidth(widthGroup());
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  // Mesmo com vários imóveis no celular, a relação de estadias cobre o mês
  // inteiro. A grade de comparação continua compacta.
  const monthly = single || width === 31 || (guide && list);
  const { days, start, end, until, dayLabels } = useMemo(() => {
    const period = calendarWindow(day, anchor, monthly ? 31 : width);
    return {
      ...period,
      dayLabels: Object.fromEntries(period.days.map((d) => [d, longDayLabel(d)])),
    };
  }, [day, anchor, monthly, width]);
  const schedules = new Map<string, Schedule>();
  if (guide) {
    for (const property of properties)
      schedules.set(property.ref, guideSchedule(property, days, now));
  }
  const readUntil = calendarReadUntil(until, single && !list && !guide ? day : undefined);
  useEffect(() => {
    onRange(start, readUntil);
  }, [start, readUntil, onRange]);
  if (guide && properties.every((p) => p.guideStatus === "review"))
    return (
      <>
        <GuideNotice properties={properties} retry={retry} />
        <div className="op-row op-tools">
          {back && (
            <button className="op-link op-back" type="button" onClick={back}>
              <ArrowLeft size={16} /> Todos os imóveis
            </button>
          )}
          <button type="button" className="op-action" onClick={retry}>
            <RotateCw size={16} /> Atualizar
          </button>
        </div>
      </>
    );
  const offset = (parseCalendarDate(start)!.getUTCDay() + 6) % 7;
  const title = monthly
    ? monthTitle(day)
    : shortDay(start) +
      (start.slice(0, 4) === end.slice(0, 4) ? "" : " " + start.slice(0, 4)) +
      " – " +
      shortDay(end) +
      " " +
      end.slice(0, 4);
  const complete = guide
    ? 0
    : properties.filter((p) => days.every((date) => nightAt(p, date, now).quality === "verified"))
        .length;
  const jump = (d: string) => {
    setAnchor(d);
    setDay(d);
  };
  const step = (delta: number) =>
    jump(monthly ? shiftMonth(day, delta) : addDaysISO(start, width * delta));
  const cell = (p: Property, date: string) => {
    const n = nightAt(p, date, now);
    const expected = schedules.get(p.ref)?.scheduled.get(date);
    const description = [detail(n, guide, expected), n.origin].filter(Boolean).join(" · ");
    return (
      <button
        key={date}
        type="button"
        className="op-cell"
        aria-pressed={date === day}
        aria-current={date === today ? "date" : undefined}
        aria-label={[p.label, dayLabels[date], description].join(" · ")}
        title={guide ? description : undefined}
        onClick={() => {
          if (!monthly && width === 5) setAnchor(start);
          setDay(date);
          if (window.innerWidth < 860)
            requestAnimationFrame(() => agenda.current?.scrollIntoView({ block: "nearest" }));
        }}
      >
        {single && (
          <span className="op-number">
            {Number(date.slice(-2))}
            {expected === "Entrada prevista" ? (
              <ArrowDown aria-hidden size={13} />
            ) : expected === "Saída prevista" ? (
              <ArrowUp aria-hidden size={13} />
            ) : expected === "Saída e entrada previstas" ? (
              <ArrowDownUp aria-hidden size={13} />
            ) : null}
          </span>
        )}
        <Mark night={n} guide={guide} />
        {single && !guide && (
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
        const period = guide && stayPeriod(n);
        const expected = schedules.get(p.ref)?.scheduled.get(date);
        const pending =
          p.guideStatus && p.guideStatus !== "ready" ? guideMessages[p.guideStatus] : null;
        return (
          <div className="op-event" key={p.ref}>
            <Mark night={n} guide={guide} />
            <div>
              {!single && <strong>{p.label}</strong>}
              <p>{pending ?? detail(n, guide, expected)}</p>
              {period && (
                <div className="op-stay">
                  {n.origin ? <strong>{n.origin}</strong> : <span>Origem em confirmação</span>}
                  <p>{period}</p>
                </div>
              )}
              {!pending && n.state === "unknown" && (
                <p>Ainda não conseguimos confirmar esta data.</p>
              )}
              {next && <p>{next}</p>}
              {!guide && !single && (!list || n.quality === "stale") && (
                <Checked now={now} property={p} />
              )}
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
      {guide && <GuideNotice properties={properties} retry={retry} />}
      <div className="op-row op-tools">
        {back && (
          <button className="op-link op-back" type="button" onClick={back}>
            <ArrowLeft size={16} /> Todos os imóveis
          </button>
        )}
        <button type="button" className="op-action" onClick={() => jump(today)}>
          Hoje
        </button>
        {hasCalendar && (
          <button type="button" className="op-action" onClick={() => setList(!list)}>
            {list ? <CalendarDays size={16} /> : <List size={16} />}
            {list ? "Grade" : guide ? "Estadias" : "Lista"}
          </button>
        )}
      </div>
      <div
        className={single && !list ? "op-individual" : "op-compare"}
        data-guide={guide || undefined}
      >
        <article className="op-card op-board">
          <div className="op-row op-period">
            <button
              className="op-icon"
              type="button"
              aria-label="Período anterior"
              disabled={start <= "1001-01-01"}
              onClick={() => step(-1)}
            >
              <ChevronLeft />
            </button>
            {guide && monthly ? (
              <MonthPicker
                value={day.slice(0, 7)}
                required
                className="op-choose-month"
                aria-label={"Escolher mês · " + title}
                onValueChange={(value) => {
                  const year = Number(value.slice(0, 4));
                  if (year > 1000 && year < 9999 && value !== day.slice(0, 7)) jump(value + "-01");
                }}
              />
            ) : (
              <h2 aria-live="polite">{title}</h2>
            )}
            <button
              className="op-icon"
              type="button"
              aria-label="Próximo período"
              disabled={end >= "9998-12-31"}
              onClick={() => step(1)}
            >
              <ChevronRight />
            </button>
          </div>
          {single && !guide && <Checked now={now} property={properties[0]!} />}
          {!guide && !refreshing && !rangeError && complete < properties.length && (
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
          {hasCalendar && !list && (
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
                      {p.guideStatus && p.guideStatus !== "ready" ? (
                        <span className="op-line-status">{guideMessages[p.guideStatus]}</span>
                      ) : (
                        days.map((d) => cell(p, d))
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {hasCalendar && !(guide && list) && <Legend guide={guide} />}
          {single && !list && hasCalendar && (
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
              {!guide && (
                <span>
                  <Ellipsis size={14} /> Continuação
                </span>
              )}
            </div>
          )}
        </article>
        {hasCalendar && (
          <section ref={agenda} aria-label="Agenda" aria-live="polite" className="op-card op-body">
            {list && guide ? (
              <>
                <GuideStays properties={properties} schedules={schedules} />
                <DailyAgenda key={start} render={() => days.map(rows)} />
              </>
            ) : list ? (
              days.map(rows)
            ) : (
              rows(day)
            )}
          </section>
        )}
      </div>
    </>
  );
}
