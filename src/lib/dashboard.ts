import type { BoardTask } from "./api/op-tasks";
import { addDaysISO, OPERATION_TIME_ZONE, parseCalendarDate } from "./local-date";
import type { Movement } from "./op-movements";
import { taskOpen } from "./op-task-state";

export type DashboardDays = 1 | 7 | 14 | 30;

export function dashboardGreeting(at = new Date()) {
  const hour = Number(
    new Intl.DateTimeFormat("pt-BR", {
      timeZone: OPERATION_TIME_ZONE,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(at),
  );
  if (hour < 12) return "Bom dia";
  if (hour < 18) return "Boa tarde";
  return "Boa noite";
}

/** Hoje já conta como o primeiro dia. As datas das reservas não são instantes UTC. */
export function dashboardPeriod(today: string, days: DashboardDays) {
  const end = addDaysISO(today, days - 1);
  return {
    end,
    includes: (date: string | null | undefined) =>
      !!date && date >= today && date <= end && parseCalendarDate(date) !== null,
  };
}

export function dashboardSchedule(
  period: ReturnType<typeof dashboardPeriod>,
  movements: Movement[] | undefined,
  routines: BoardTask[] | undefined,
) {
  const moves = movements?.filter((m) => period.includes(m.date));
  const tasks = routines
    ?.filter((t) => period.includes(t.dueDate) && taskOpen(t))
    .sort((a, b) => (a.scheduledTime || "99:99").localeCompare(b.scheduledTime || "99:99"));
  return {
    arrivals: moves?.filter((m) => m.type === "checkin").length,
    departures: moves?.filter((m) => m.type === "checkout").length,
    cleanings: tasks?.filter((t) => t.kind === "limpeza").length,
    inspections: tasks?.filter((t) => t.kind === "vistoria").length,
    // A Agenda exibe as saídas antes das entradas. O horário da reserva nem sempre está disponível.
    moves: moves ?? [],
    tasks: tasks ?? [],
    complete: moves !== undefined && tasks !== undefined,
  };
}
