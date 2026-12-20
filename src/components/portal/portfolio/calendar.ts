import { addDaysISO, formatCalendarDate, parseCalendarDate } from "../../../lib/local-date";

export const labels = {
  occupied: ["O", "Ocupado"],
  free: ["L", "Livre"],
  owner_use: ["U", "Uso próprio"],
  blocked: ["B", "Bloqueado"],
  maintenance: ["M", "Manutenção"],
  renovation: ["R", "Reforma"],
  unknown: ["?", "Em confirmação"],
} as const;

export type Night = {
  state: keyof typeof labels;
  quality: "verified" | "partial" | "stale" | "conflict" | "unavailable";
  arrival: boolean | null;
  departure: boolean | null;
  continues?: boolean;
  origin?: "Airbnb" | "Booking.com" | "Direta" | "Decolar" | undefined;
  checkIn?: string | undefined;
  checkOut?: string | undefined;
};

// Somente campos da projeção autorizada. O servidor deverá negar lotes mistos
// e converter datas fora da vigência em unknown antes de enviar a resposta.
export type Property = {
  ref: string;
  label: string;
  lastReliableAt: string | null;
  validThrough: string | null;
  nights: Partial<Record<string, Night>>;
  guideStatus?: "ready" | "review" | "unavailable" | "loading";
};

export const uncertain: Night = {
  state: "unknown",
  quality: "unavailable",
  arrival: null,
  departure: null,
};

export function nightAt(property: Property, day: string, now: number): Night {
  const row = property.nights[day];
  const deadline = Date.parse(property.validThrough ?? "");
  if (
    !row ||
    !parseCalendarDate(day) ||
    !Object.hasOwn(labels, row.state) ||
    row.quality === "unavailable"
  )
    return uncertain;
  const seen = Date.parse(property.lastReliableAt ?? "");
  const zoned = (iso: string | null) => /(?:Z|[+-]\d{2}:\d{2})$/.test(iso ?? "");
  const fresh =
    Number.isFinite(now) &&
    zoned(property.lastReliableAt) &&
    zoned(property.validThrough) &&
    seen <= now &&
    now < deadline;
  // A projeção administrativa do Guia comprova impedimentos, mas omite parte
  // das reservas. Não inferir noites livres nem exibir movimentos nessa fonte.
  if (property.guideStatus) {
    if (property.guideStatus !== "ready") return uncertain;
    if (row.quality === "conflict") return { ...uncertain, quality: "conflict" };
    if (row.state === "free" || row.state === "unknown") return uncertain;
    if (row.quality === "stale" || (property.validThrough !== null && !fresh))
      return { ...uncertain, state: row.state, quality: "stale" };
    if (row.quality !== "partial") return uncertain;
    const result: Night = { ...uncertain, state: row.state, quality: "partial" };
    const { checkIn, checkOut, origin } = row;
    if (
      row.state === "occupied" &&
      checkIn &&
      checkOut &&
      parseCalendarDate(checkIn) &&
      parseCalendarDate(checkOut) &&
      checkIn <= day &&
      day < checkOut
    ) {
      result.checkIn = checkIn;
      result.checkOut = checkOut;
      if (origin && ["Airbnb", "Booking.com", "Direta", "Decolar"].includes(origin))
        result.origin = origin;
    }
    return result;
  }
  if (row.state === "unknown")
    return row.quality === "stale" ? { ...uncertain, quality: "stale" } : uncertain;
  if (row.state === "free" && (row.arrival !== false || row.continues)) return uncertain;
  if (fresh && row.quality === "verified") return row;
  // Sem confirmação, nunca conservar um "Livre" ou movimentos. Um impedimento
  // conhecido ainda é apresentado, explicitamente pendente de atualização.
  return {
    ...uncertain,
    state: row.state === "free" ? "unknown" : row.state,
    quality:
      fresh || (property.validThrough === null && row.quality !== "verified")
        ? row.quality
        : "stale",
  };
}

function guideStay(night: Night) {
  if (night.state !== "occupied" || night.quality !== "partial") return null;
  const { checkIn, checkOut } = night;
  if (!checkIn || !checkOut) return null;
  const start = parseCalendarDate(checkIn);
  const end = parseCalendarDate(checkOut);
  if (!start || !end || end <= start) return null;
  const nights = (end.getTime() - start.getTime()) / 86_400_000;
  return {
    checkIn,
    checkOut,
    origin: night.origin,
    duration: `${nights} ${nights === 1 ? "noite" : "noites"}`,
  };
}

export function stayPeriod(night: Night) {
  const stay = guideStay(night);
  if (!stay) return null;
  return `${formatCalendarDate(stay.checkIn)} a ${formatCalendarDate(stay.checkOut)} · ${stay.duration}`;
}

// Cada reserva pode ocupar várias noites. Nunca deduzir entrada ou saída da
// sequência de ocupações, nem juntar reservas com saída e entrada no mesmo dia.
export function visibleGuideStays(property: Property, days: string[], now: number) {
  if (property.guideStatus !== "ready") return [];
  const rows = days.map((day) => ({ day, stay: guideStay(nightAt(property, day, now)) }));
  const stays = new Map<string, NonNullable<ReturnType<typeof guideStay>>>();
  for (const { stay } of rows) {
    if (!stay || stays.has(stay.checkIn)) continue;
    // Uma estadia pode cruzar o mês. Conferir somente as noites visíveis.
    const slice = rows.filter(({ day }) => stay.checkIn <= day && day < stay.checkOut);
    if (slice.some((r) => r.stay?.checkIn !== stay.checkIn || r.stay.checkOut !== stay.checkOut))
      continue;
    const sameOrigin = slice.every((r) => r.stay?.origin === stay.origin);
    stays.set(stay.checkIn, { ...stay, origin: sameOrigin ? stay.origin : undefined });
  }
  return [...stays.values()];
}

// Datas previstas da reserva, sem inferir presença de hóspedes ou disponibilidade.
// Não buscar a saída de uma reserva fora do período autorizado e visível.
export function guideSchedule(property: Property, days: string[], now: number) {
  const stays = visibleGuideStays(property, days, now);
  const scheduled = new Map<
    string,
    "Entrada prevista" | "Saída prevista" | "Saída e entrada previstas"
  >();
  const arrivals = new Set(stays.map((stay) => stay.checkIn));
  const departures = new Set(stays.map((stay) => stay.checkOut));
  for (const day of days) {
    const incoming = arrivals.has(day);
    if (departures.has(day)) {
      const night = nightAt(property, day, now);
      if (night.quality === "stale" || night.quality === "conflict") continue;
      scheduled.set(day, incoming ? "Saída e entrada previstas" : "Saída prevista");
    } else if (incoming) scheduled.set(day, "Entrada prevista");
  }
  return { stays, scheduled };
}

export function movement(night: Night) {
  if (night.quality !== "verified" || night.state === "unknown") return "";
  if (night.arrival && night.departure) return "Saída e entrada";
  if (night.arrival) return "Entrada";
  if (night.departure) return "Saída";
  return "";
}

export function sequence(start: string, count: number) {
  return Array.from({ length: count }, (_, i) => addDaysISO(start, i));
}

export function monday(day: string) {
  return addDaysISO(day, -((parseCalendarDate(day)!.getUTCDay() + 6) % 7));
}

export function monthDays(day: string) {
  const start = day.slice(0, 7) + "-01";
  const date = parseCalendarDate(start)!;
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return sequence(start, date.getUTCDate());
}

export function shiftMonth(day: string, delta: number) {
  const date = parseCalendarDate(day.slice(0, 7) + "-01")!;
  date.setUTCMonth(date.getUTCMonth() + delta);
  const last = monthDays(date.toISOString().slice(0, 10));
  return last[Math.min(Number(day.slice(-2)), last.length) - 1]!;
}

export function shortDay(day: string) {
  return parseCalendarDate(day)!
    .toLocaleDateString("pt-BR", { day: "numeric", month: "short", timeZone: "UTC" })
    .replace(".", "");
}

export function monthTitle(day: string) {
  const title = parseCalendarDate(day)!.toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return title.charAt(0).toUpperCase() + title.slice(1);
}

const movementHorizon = 31;

// A grade é limitada ao mês. O detalhe também precisa enxergar os 31 dias
// seguintes ao dia selecionado, inclusive quando a saída cai no próximo mês.
export function calendarReadUntil(visibleUntil: string, detailDay?: string) {
  if (!detailDay) return visibleUntil;
  const exclusive = addDaysISO(detailDay, movementHorizon + 1);
  return exclusive > visibleUntil ? exclusive : visibleUntil;
}

export function nextMovement(p: Property, day: string, now: number) {
  if (nightAt(p, day, now).quality !== "verified") return null;
  for (const date of sequence(addDaysISO(day, 1), movementHorizon)) {
    const night = nightAt(p, date, now);
    if (night.quality !== "verified" || night.arrival === null || night.departure === null)
      return null;
    if (movement(night)) return movement(night) + " em " + shortDay(date);
  }
  return null;
}

export function widthGroup(): 5 | 7 | 31 {
  if (typeof window === "undefined") return 7;
  return window.innerWidth < 375 ? 5 : window.innerWidth >= 1040 ? 31 : 7;
}

// A tela compacta anda de cinco em cinco a partir da primeira noite exibida.
// Selecionar outro dia do mesmo período não muda a consulta ou pula noites.
export function calendarWindow(day: string, anchor: string, width: 5 | 7 | 31) {
  const days =
    width === 31
      ? monthDays(day)
      : sequence(
          width === 7 ? monday(day) : day >= anchor && day < addDaysISO(anchor, 5) ? anchor : day,
          width,
        );
  const start = days[0]!;
  const end = days[days.length - 1]!;
  return { days, start, end, until: addDaysISO(end, 1) };
}
