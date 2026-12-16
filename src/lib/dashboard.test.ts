import { describe, expect, it } from "vitest";
import type { BoardTask } from "./api/op-tasks";
import { dashboardGreeting, dashboardPeriod, dashboardSchedule } from "./dashboard";
import { buildMovements } from "./op-movements";

const today = "2026-12-31";
const period = dashboardPeriod(today, 1);
const stay = { implementationId: "property", property: "Apartamento", guest: null, channel: null };
const moves = buildMovements(
  [
    { ...stay, id: "one", checkin: "2026-12-30", checkout: today },
    { ...stay, id: "two", checkin: today, checkout: "2027-01-02" },
    { ...stay, id: "three", implementationId: "second", checkin: today, checkout: "2027-01-05" },
  ],
  today,
  today,
);
const task: BoardTask = {
  id: "routine",
  source: "admin",
  title: "Limpeza",
  status: "pendente",
  kind: "limpeza",
  dueDate: today,
  scheduledTime: null,
  responsibleUserId: null,
  priority: null,
  assignments: [],
  totalAmount: null,
  createdAt: today,
  updatedAt: today,
  propertyId: null,
  propertyName: null,
  reservationCode: null,
  reservationId: null,
};

describe("Agenda do painel e BI", () => {
  it("preserva as duas chegadas, a saída e a única limpeza em aberto", () => {
    expect(
      dashboardSchedule(period, moves, [
        task,
        { ...task, status: "concluida" },
        { ...task, status: "cancelada" },
        { ...task, dueDate: "2027-01-01" },
      ]),
    ).toMatchObject({ arrivals: 2, departures: 1, cleanings: 1, complete: true, tasks: [task] });
  });

  it("distingue a agenda vazia de fontes ausentes e mostra o que chegou", () => {
    expect(dashboardSchedule(period, [], [])).toMatchObject({
      arrivals: 0,
      departures: 0,
      cleanings: 0,
      complete: true,
    });
    expect(dashboardSchedule(period, undefined, [task])).toMatchObject({
      arrivals: undefined,
      departures: undefined,
      cleanings: 1,
      complete: false,
    });
    expect(dashboardSchedule(period, moves, undefined)).toMatchObject({
      arrivals: 2,
      departures: 1,
      cleanings: undefined,
      complete: false,
    });
  });

  it.each([
    [7, "2027-01-06"],
    [14, "2027-01-13"],
    [30, "2027-01-29"],
  ] as const)("conta %i dias incluindo hoje", (days, end) => {
    const range = dashboardPeriod(today, days);
    expect(range.end).toBe(end);
    expect(range.includes(today)).toBe(true);
    expect(range.includes(end)).toBe(true);
    expect(range.includes("2026-12-30")).toBe(false);
    expect(range.includes("2027-01-30")).toBe(false);
  });

  it("descarta datas inválidas, passadas e de fora da janela", () => {
    const range = dashboardPeriod("2027-02-28", 7);
    const dates = ["2027-02-27", "2027-02-28", "2027-02-29", "2027-03-06", "2027-03-07", ""];
    const tasks = dates.map((dueDate) => ({
      ...task,
      kind: "vistoria",
      dueDate,
      status: "em_andamento",
    }));
    const entries = dates.map((date) => ({ ...moves[1]!, date }));
    expect(dashboardSchedule(range, entries, tasks)).toMatchObject({ arrivals: 2, inspections: 2 });
  });

  it("usa o horário de São Paulo para a saudação", () => {
    expect(dashboardGreeting(new Date("2027-01-01T02:30:00Z"))).toBe("Boa noite");
    expect(dashboardGreeting(new Date("2027-01-01T14:59:00Z"))).toBe("Bom dia");
    expect(dashboardGreeting(new Date("2027-01-01T15:00:00Z"))).toBe("Boa tarde");
  });
});
