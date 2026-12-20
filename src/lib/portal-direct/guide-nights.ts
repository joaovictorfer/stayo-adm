import { addDaysISO, parseCalendarDate } from "../local-date";
import { ownerSessionId } from "../owner-portal-eligibility";
import type { CentralReservation } from "../stayo-central/provider-contracts";

export type GuideRow = Pick<
  CentralReservation,
  | "id"
  | "property_id"
  | "checkin_date"
  | "checkout_date"
  | "status"
  | "cancelled_at"
  | "is_block"
  | "channel"
  | "source_channel"
> & { review?: boolean; block_purpose?: CentralReservation["block_purpose"] | undefined };

export type GuideNight = {
  state: "occupied" | "blocked" | "owner_use" | "maintenance" | "renovation" | "unknown";
  quality: "partial" | "conflict";
  arrival: null;
  departure: null;
  origin?: "Airbnb" | "Booking.com" | "Direta" | "Decolar";
  checkIn?: string;
  checkOut?: string;
};

function channel(value: string | null): GuideNight["origin"] {
  switch (value?.trim().toLowerCase()) {
    case "airbnb":
      return "Airbnb";
    case "booking":
    case "booking.com":
      return "Booking.com";
    case "direta":
    case "direto":
    case "direct":
      return "Direta";
    case "decolar":
    case "decolar.com":
      return "Decolar";
    default:
      return undefined;
  }
}

type Stay = {
  start: string;
  end: string;
  state: GuideNight["state"];
  purpose: "owner_use" | "maintenance" | "renovation" | null;
  origin: GuideNight["origin"];
  overlaps: boolean;
};

function invalid(): never {
  throw new Error("Não foi possível validar o calendário do Guia.");
}

// Mesmo critério no resumo interno e na projeção de noites. Bloqueios são
// classificados separadamente, e nunca entram na contagem de estadias.
export function confirmedGuideStay(row: GuideRow, today: string) {
  const { checkin_date: start, checkout_date: end } = row;
  return (
    !row.review &&
    !!start &&
    !!end &&
    start < end &&
    row.cancelled_at === null &&
    (row.status === "confirmed" ||
      (row.status === "in_progress" && start <= today && today <= end) ||
      (row.status === "finished" && end <= today))
  );
}

// A API administrativa pode omitir reservas. Só projetamos impedimentos e
// incertezas. Nem a consulta vazia nem uma saída comprovam uma noite livre.
export function projectGuideNights(
  rows: GuideRow[],
  propertyId: string,
  from: string,
  until: string,
  today: string,
  entitlement?: { start: string; end: string | null },
): Record<string, GuideNight> {
  const first = parseCalendarDate(from);
  const last = parseCalendarDate(until);
  if (
    !ownerSessionId.safeParse(propertyId).success ||
    !first ||
    !last ||
    from >= until ||
    last.getTime() - first.getTime() > 93 * 86400000 ||
    !parseCalendarDate(today)
  )
    invalid();
  if (
    entitlement &&
    (!parseCalendarDate(entitlement.start) ||
      entitlement.start > today ||
      (entitlement.end !== null &&
        (!parseCalendarDate(entitlement.end) || entitlement.end < today)))
  )
    invalid();

  const ids = new Set<string>();
  const stays: Stay[] = [];
  for (const row of rows) {
    const { id, checkin_date: start, checkout_date: end } = row;
    if (
      !id ||
      !ownerSessionId.safeParse(id).success ||
      ids.has(id.toLowerCase()) ||
      row.property_id !== propertyId ||
      typeof row.is_block !== "boolean" ||
      !start ||
      !end ||
      !parseCalendarDate(start) ||
      !parseCalendarDate(end) ||
      start >= end
    )
      invalid();
    ids.add(id.toLowerCase());
    if (row.status === "cancelled") continue;
    const confirmed = confirmedGuideStay(row, today);
    // O canal administrativo pode ter um valor padrão mesmo sem origem na coleta.
    const source = channel(row.source_channel);
    const purpose = row.block_purpose;
    stays.push({
      start,
      end,
      state: !confirmed ? "unknown" : row.is_block ? "blocked" : "occupied",
      purpose:
        purpose === "owner_use" || purpose === "maintenance" || purpose === "renovation"
          ? purpose
          : null,
      origin: source === channel(row.channel) ? source : undefined,
      overlaps: false,
    });
  }

  // Reter o detalhe de toda a estadia em conflito, inclusive quando a
  // sobreposição informada pelo Guia cai fora da janela visível.
  stays.sort((a, b) => a.start.localeCompare(b.start));
  let longest: Stay | undefined;
  for (const stay of stays) {
    if (longest && stay.start < longest.end) {
      longest.overlaps = true;
      stay.overlaps = true;
    }
    if (!longest || stay.end > longest.end) longest = stay;
  }

  const nights: Record<string, GuideNight> = {};
  for (const stay of stays) {
    const fullStay =
      !entitlement ||
      (stay.start >= entitlement.start &&
        (entitlement.end === null || stay.end <= entitlement.end));
    const start = stay.start > from ? stay.start : from;
    const end = stay.end < until ? stay.end : until;
    for (let day = start; day < end; day = addDaysISO(day, 1)) {
      if (entitlement && (day < entitlement.start || (entitlement.end && day > entitlement.end)))
        continue;
      const conflict = !!nights[day];
      const night: GuideNight = {
        state: conflict ? "unknown" : stay.state,
        quality: conflict ? "conflict" : "partial",
        arrival: null,
        departure: null,
      };
      // Só classificar a partir da decisão operacional do Guia. Nunca usar
      // observações privadas nem revelar o motivo fora da vigência integral.
      if (stay.state === "blocked" && stay.purpose && !stay.overlaps && fullStay)
        night.state = stay.purpose;
      if (stay.state === "occupied" && !stay.overlaps && fullStay) {
        night.checkIn = stay.start;
        night.checkOut = stay.end;
        if (stay.origin) night.origin = stay.origin;
      }
      nights[day] = night;
    }
  }
  return nights;
}
